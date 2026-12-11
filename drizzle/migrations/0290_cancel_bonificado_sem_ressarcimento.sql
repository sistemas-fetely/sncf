-- CANCEL-BONIFICADO (VD-0254): sincroniza as definições vivas alteradas em 10/12 e fecha sem ressarcimento quando nada foi pago.

CREATE OR REPLACE FUNCTION public.vd_abrir_cancelamento_com_nf(p_pedido_id uuid, p_motivo text, p_produto_saiu boolean DEFAULT NULL::boolean, p_itens jsonb DEFAULT NULL::jsonb, p_desfecho text DEFAULT 'reembolso'::text, p_motivo_codigo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- PEDIDOS SITE SP · CANCELAMENTO/DEVOLUCAO COM NF (03/10/2026; 04/12/2026 VD-DEVOLUCAO-PARCIAL-E-DESFECHO).
-- NAO usa registrar_devolucao_pedido (B2B): la o titulo pago sem lastro bancario vira "pago fantasma" — na venda direta o
-- titulo nasce pago pelo adiantamento, e o dinheiro volta pelo motor de reembolso (vd_devolucao) ou vira credito (haver).
-- p_itens [{sku, quantidade}] = PARCIAL: so esses itens voltam; valor = qtd x valor unitario da NF (frete nao volta);
--   titulos e situacao do Bling ficam como estao (o pedido segue valido). Sem p_itens = TOTAL, como sempre.
-- p_desfecho: reembolso (abre vd_devolucao) | haver (credito nasce na conferencia, sem reembolso) | nenhum (a definir).
DECLARE v_uid uuid := auth.uid(); v record; v_nf record; v_saiu boolean; v_fiscal text; v_num text; v_dev uuid; v_itens int;
  v_pago numeric; v_valor numeric; v_vd uuid; v_tit int := 0; v_bling uuid;
  v_parcial boolean; v_tipo text; x jsonb; v_linha jsonb; v_q numeric; v_vu numeric; v_sel jsonb := '[]'::jsonb; v_motivo_cod text;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT public.tem_permissao('tela.venda_direta_gestao', v_uid) THEN
    RAISE EXCEPTION 'Sem permissao para solicitar cancelamento.' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 5 THEN RAISE EXCEPTION 'Informe o motivo (minimo 5 caracteres).' USING ERRCODE = '22023'; END IF;
  IF coalesce(p_desfecho,'') NOT IN ('reembolso','haver','nenhum','sem_ressarcimento') THEN
    RAISE EXCEPTION 'Desfecho deve ser reembolso, haver (crédito), sem ressarcimento ou nenhum (a definir).' USING ERRCODE = '22023'; END IF;
  v_parcial := p_itens IS NOT NULL AND jsonb_typeof(p_itens) = 'array' AND jsonb_array_length(p_itens) > 0;
  v_tipo := CASE WHEN v_parcial THEN 'parcial' ELSE 'total' END;

  SELECT p.id, p.id_externo, p.estagio, p.origem, p.cancelado_em, p.parceiro_id, p.forma_solicitada INTO v
    FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Este cancelamento so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % ja cancelado.', v.id_externo; END IF;
  SELECT n.id, n.numero, coalesce(n.autorizada_em, n.emitida_em, n.data_emissao::timestamptz) AS autorizada, n.situacao, n.itens_json INTO v_nf FROM nfs_emitidas n
   WHERE n.pedido_venda_id = v.id AND n.situacao = 'autorizada' ORDER BY coalesce(n.autorizada_em, n.emitida_em, n.data_emissao::timestamptz) DESC NULLS LAST LIMIT 1;
  IF v_nf.id IS NULL THEN RAISE EXCEPTION 'Pedido % nao tem NF autorizada — use o cancelamento sem NF.', v.id_externo; END IF;
  IF EXISTS (SELECT 1 FROM devolucao WHERE pedido_id = v.id AND status <> 'cancelada') THEN
    RAISE EXCEPTION 'Pedido % ja tem cancelamento/devolucao aberto.', v.id_externo; END IF;
  IF EXISTS (SELECT 1 FROM vd_devolucao WHERE pedido_id = v.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou')) THEN
    RAISE EXCEPTION 'Pedido % ja tem reembolso em andamento.', v.id_externo; END IF;

  SELECT coalesce(sum(valor),0) INTO v_pago FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL;
  -- 10/12/2026 CANCEL-BONIFICADO (VD-0254): pedido sem pagamento (bonificacao/garantia) cancela com valor 0, sem reembolso nem credito.
  -- 11/12/2026: nada pago -> desfecho sempre 'sem_ressarcimento', valor 0 (nunca vd_devolucao nem haver).
  IF v_pago <= 0 THEN
    IF p_desfecho NOT IN ('nenhum','sem_ressarcimento') THEN
      RAISE EXCEPTION 'Pedido sem pagamento (bonificação): não há reembolso nem crédito.' USING ERRCODE = '22023'; END IF;
    p_desfecho := 'sem_ressarcimento';
  END IF;

  IF v_parcial THEN
    IF (SELECT count(*) <> count(DISTINCT btrim(e->>'sku')) FROM jsonb_array_elements(p_itens) e) THEN
      RAISE EXCEPTION 'Item repetido na lista da devolução parcial.' USING ERRCODE = '22023'; END IF;
    v_valor := 0;
    FOR x IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
      v_linha := NULL;
      SELECT li INTO v_linha FROM jsonb_array_elements(coalesce(v_nf.itens_json, '[]'::jsonb)) li
       WHERE li->>'codigo' = btrim(x->>'sku') LIMIT 1;
      IF v_linha IS NULL THEN
        RAISE EXCEPTION 'SKU % não está na NF %.', coalesce(x->>'sku','?'), v_nf.numero USING ERRCODE = '22023'; END IF;
      v_q := coalesce(nullif(x->>'quantidade','')::numeric, 0);
      IF v_q <= 0 OR v_q > (v_linha->>'quantidade')::numeric THEN
        RAISE EXCEPTION 'SKU %: quantidade deve ser entre 1 e %.', x->>'sku', v_linha->>'quantidade' USING ERRCODE = '22023'; END IF;
      v_vu := coalesce(nullif(v_linha->>'valor','')::numeric,
                       nullif(v_linha->>'valor_total','')::numeric / nullif((v_linha->>'quantidade')::numeric, 0));
      IF v_vu IS NULL THEN RAISE EXCEPTION 'SKU % sem valor unitário na NF %.', x->>'sku', v_nf.numero; END IF;
      v_sel := v_sel || jsonb_build_object('sku', v_linha->>'codigo', 'descricao', v_linha->>'descricao', 'quantidade', v_q, 'valor_unitario', v_vu);
      v_valor := v_valor + v_q * v_vu;
    END LOOP;
    v_valor := least(round(v_valor, 2), v_pago);
    IF v_valor <= 0 AND v_pago > 0 THEN RAISE EXCEPTION 'Devolução parcial sem valor.'; END IF;
  ELSE
    v_valor := v_pago;
  END IF;

  -- produto saiu? informado pela tela, senao deduzido do estagio (retirado/em transporte/entregue = saiu)
  v_saiu := coalesce(p_produto_saiu, v.estagio IN ('em_transporte','entregue'));
  -- parcial nunca cancela a NF (ela continua valendo para o resto do pedido)
  v_fiscal := CASE WHEN NOT v_parcial AND NOT v_saiu AND v_nf.autorizada > now() - interval '24 hours' THEN 'cancelar_nf' ELSE 'nf_devolucao' END;

  SELECT valor INTO v_motivo_cod FROM parametros WHERE categoria = 'devolucao_motivo' AND ativo AND valor = p_motivo_codigo LIMIT 1;

  v_num := public.fn_devolucao_gerar_numero('site_sp', v.id, NULL);
  INSERT INTO devolucao (numero, canal, tipo, pedido_id, parceiro_id, status, motivo_texto, motivo_codigo, desfecho, valor_credito,
                         criado_por, sem_retorno_fisico, nf_original_id, fiscal_acao)
  VALUES (v_num, 'site_sp', v_tipo, v.id, v.parceiro_id, 'aguardando_retorno', btrim(p_motivo), v_motivo_cod, p_desfecho, v_valor,
          v_uid, NOT v_saiu, v_nf.id, v_fiscal)
  RETURNING id INTO v_dev;

  IF v_parcial THEN
    INSERT INTO devolucao_item (devolucao_id, sku, descricao, qtd_declarada, valor_unitario)
    SELECT v_dev, s->>'sku', s->>'descricao', (s->>'quantidade')::numeric, (s->>'valor_unitario')::numeric
      FROM jsonb_array_elements(v_sel) s;
  ELSE
    INSERT INTO devolucao_item (devolucao_id, sku, descricao, qtd_declarada, valor_unitario)
    SELECT v_dev, i.sku, max(i.descricao), sum(i.quantidade),
           CASE WHEN sum(i.quantidade) > 0 THEN round(sum(coalesce(i.subtotal, i.quantidade*i.valor_unitario))/sum(i.quantidade), 4) END
      FROM pedido_itens i WHERE i.pedido_id = v.id AND i.sku IS NOT NULL AND i.quantidade > 0 GROUP BY i.sku;
  END IF;
  GET DIAGNOSTICS v_itens = ROW_COUNT;

  IF NOT v_parcial THEN
    UPDATE titulo_a_receber SET status = 'devolvido', nf_devolucao = v_num
     WHERE pedido_id = v.id AND status NOT IN ('devolvido','cancelado','baixado_por_perda','cancelado_recuperacao');
    GET DIAGNOSTICS v_tit = ROW_COUNT;
  END IF;

  -- so reembolso abre o motor de reembolso; credito (haver) nasce na conferencia; nenhum = decisao depois
  IF p_desfecho = 'reembolso' THEN
    v_vd := public.fn_devolucao_site_sp_abrir_reembolso(v_dev);
  END IF;

  IF NOT v_parcial THEN
    v_bling := public.fn_bling_situacao_enfileirar(v.id, 'Devolução solicitada', 'Cancelamento com NF: ' || btrim(p_motivo));
  END IF;

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
  VALUES (v.id, 'devolucao', v.estagio, v.estagio,
          v_num || CASE WHEN v_parcial THEN ' · Devolução parcial solicitada: ' ELSE ' · Cancelamento com NF solicitado: ' END
          || btrim(p_motivo) || ' · NF ' || coalesce(v_nf.numero::text,'?') ||
          CASE v_fiscal WHEN 'cancelar_nf' THEN ' → cancelar a NF no Bling (até ' || to_char((v_nf.autorizada + interval '24 hours') AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') || ')'
                        ELSE ' → NF de devolução' END ||
          CASE WHEN v_saiu THEN ' · produto volta' ELSE ' · produto não saiu' END ||
          CASE p_desfecho WHEN 'haver' THEN ' · crédito (haver) de R$ ' || to_char(v_valor, 'FM999G990D00')
                          WHEN 'reembolso' THEN ' · reembolso de R$ ' || to_char(v_valor, 'FM999G990D00')
                          WHEN 'sem_ressarcimento' THEN ' · sem ressarcimento (nada pago)'
                          ELSE ' · desfecho a definir (R$ ' || to_char(v_valor, 'FM999G990D00') || ')' END,
          jsonb_build_object('devolucao_id', v_dev, 'devolucao_numero', v_num, 'reembolso_id', v_vd, 'fiscal_acao', v_fiscal,
                             'tipo', v_tipo, 'desfecho', p_desfecho, 'valor', v_valor,
                             'produto_saiu', v_saiu, 'nf_original', v_nf.numero, 'titulos_devolvidos', v_tit, 'por', v_uid), false);
  -- CANCEL-BONIFICADO: total sem pagamento e produto não saiu -> o pedido é cancelado (sai de em_separacao e da Mesa SP).
  IF p_desfecho = 'sem_ressarcimento' AND NOT v_parcial AND NOT v_saiu THEN
    PERFORM public.cancelar_pedido(p_pedido_id, p_motivo, true);
  END IF;
  BEGIN PERFORM public.fn_devolucao_avaliar_encerramento(v_dev); EXCEPTION WHEN others THEN NULL; END;

  RETURN jsonb_build_object('ok', true, 'devolucao_id', v_dev, 'devolucao_numero', v_num, 'reembolso_id', v_vd,
    'meio', (SELECT meio FROM vd_devolucao WHERE id = v_vd),
    'tipo', v_tipo, 'desfecho', p_desfecho,
    'valor', v_valor, 'fiscal_acao', v_fiscal, 'produto_saiu', v_saiu, 'nf_numero', v_nf.numero,
    'prazo_cancelar_nf', CASE WHEN v_fiscal = 'cancelar_nf' THEN v_nf.autorizada + interval '24 hours' END,
    'itens', v_itens, 'titulos_devolvidos', v_tit, 'bling', v_bling IS NOT NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.declarar_cancelamento(p_pedido_id uuid, p_tipo text, p_motivo text, p_itens jsonb DEFAULT NULL::jsonb, p_desfecho text DEFAULT NULL::text, p_motivo_codigo text DEFAULT NULL::text, p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  m jsonb; e jsonb; v_pend text[] := '{}'; v_canal text; v_momento text; v_rpc text; v_ok_esteira boolean;
  v_nf_itens jsonb; v_itens jsonb := '[]'::jsonb; v_valor numeric := 0; x jsonb; v_linha jsonb;
  v_res jsonb; v_pago boolean := false; v_complementares text[] := '{}'; v_fiscal text; v_b2b jsonb; v_tit_id uuid; v_tit_num text; v_tit_saldo numeric; v_tit_venc date; v_nota text;
begin
  -- F4.2 DEVOLUÇÃO · ENTRADA ÚNICA (26/10/2026).
  -- DECLARAR-O-FATO, SISTEMA-ESCOLHE-A-ESTEIRA: o humano declara pedido · total/parcial · itens · motivo;
  -- o momento (fn_pedido_momento) + cancelamento_esteira escolhem a esteira; a RPC existente executa.
  -- Invoker: as permissões de cada RPC de destino valem para quem declarou.
  -- p_itens (parcial): [{sku, quantidade}] — descrição e valor vêm da NF de saída.
  -- p_desfecho: B2C opcional (decisão comercial depois); B2B exigido até a F4.5.
  -- 04/12/2026 VD-DEVOLUCAO-PARCIAL-E-DESFECHO: Site SP com NF aceita parcial e desfecho (haver | reembolso | nenhum);
  -- total sem desfecho segue reembolso (compatível com o que já existia); parcial exige o desfecho.
  m := public.fn_pedido_momento(p_pedido_id);
  if not (m->>'ok')::boolean then
    return jsonb_build_object('ok', false, 'erro', m->>'erro');
  end if;
  v_canal := m->>'canal_devolucao';
  v_momento := m->>'momento';

  if p_tipo not in ('total','parcial') then
    return jsonb_build_object('ok', false, 'erro', 'Tipo inválido: use total ou parcial.');
  end if;

  select el into e from jsonb_array_elements(m->'esteiras') el where el->>'tipo' = p_tipo;
  v_rpc := e->>'rpc_alvo';

  -- 1) a esteira cabe neste momento?
  if e is null then
    v_pend := v_pend || 'Sem esteira cadastrada para este momento.'::text;
  elsif not (e->>'permitido')::boolean then
    v_pend := v_pend || ((e->>'o_que_acontece') || coalesce(' (' || (m->'devolucao_aberta'->>'numero') || ')', ''));
  elsif not (e->>'implementado')::boolean then
    v_pend := v_pend || ('Esteira ainda não existe no sistema: ' || coalesce(e->>'lacuna', e->>'esteira'));
  end if;
  v_ok_esteira := cardinality(v_pend) = 0;

  -- TRAVA-NF (27/10/2026): pedido já cancelado com NF autorizada não se cancela de novo —
  -- só abre a devolução sem retorno físico da NF (o SNCF gera a NF de entrada no Bling).
  if v_ok_esteira and v_rpc = 'cancelar_pedido' and v_momento = 'nf_nao_expedida'
     and exists (select 1 from pedidos where id = p_pedido_id and estagio = 'cancelado') then
    v_rpc := 'abrir_devolucao_nf_nao_expedida';
  end if;

  if length(btrim(coalesce(p_motivo,''))) < 5 then
    v_pend := v_pend || 'Motivo obrigatório (mínimo 5 caracteres).'::text;
  end if;

  -- 2) itens (parcial), conferidos contra a NF de saída — só se a esteira cabe
  if v_ok_esteira and p_tipo = 'parcial' then
    select n.itens_json into v_nf_itens from nfs_emitidas n where n.id = (m->'nf'->>'id')::uuid;
    if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
      v_pend := v_pend || 'Parcial exige os itens e quantidades.'::text;
    elsif v_nf_itens is null then
      v_pend := v_pend || 'Parcial exige NF de saída para conferir os itens.'::text;
    else
      for x in select * from jsonb_array_elements(p_itens) loop
        v_linha := null;
        select li into v_linha from jsonb_array_elements(v_nf_itens) li
         where li->>'codigo' = btrim(x->>'sku') limit 1;
        if v_linha is null then
          v_pend := v_pend || ('SKU ' || coalesce(x->>'sku','?') || ' não está na NF ' || (m->'nf'->>'numero') || '.');
        elsif coalesce((x->>'quantidade')::numeric, 0) <= 0
              or (x->>'quantidade')::numeric > (v_linha->>'quantidade')::numeric then
          v_pend := v_pend || ('SKU ' || (x->>'sku') || ': quantidade deve ser entre 1 e ' || (v_linha->>'quantidade') || '.');
        else
          v_itens := v_itens || jsonb_build_object('sku', v_linha->>'codigo', 'descricao', v_linha->>'descricao',
                       'quantidade', (x->>'quantidade')::numeric, 'valor_unitario', (v_linha->>'valor')::numeric);
          v_valor := v_valor + (x->>'quantidade')::numeric * (v_linha->>'valor')::numeric;
        end if;
      end loop;
      v_valor := round(v_valor, 2);
    end if;
  end if;

  -- 3) desfecho por canal
  -- 25/11/2026 B2B-SEM-PAGAMENTO (caso PED-2380): nada pago -> sem ressarcimento (boletos em baixa, sem haver), como no DEV-2366.
  if v_ok_esteira and v_rpc = 'registrar_devolucao_pedido' then
    v_b2b := public.fn_devolucao_haver_disponivel_b2b(p_pedido_id);
    if coalesce((v_b2b->>'pago')::numeric, 0) = 0 then
      if coalesce(p_desfecho,'nenhum') not in ('nenhum','troca') then
        v_pend := v_pend || 'Nada foi pago neste pedido: não há haver nem reembolso. A devolução sai sem ressarcimento (boletos em baixa).'::text;
      else
        v_nota := ' Nada pago: sem ressarcimento — boletos em baixa, sem haver.';
      end if;
    elsif coalesce(p_desfecho,'') not in ('haver','troca','reembolso') then
      v_pend := v_pend || 'B2B ainda exige o desfecho na abertura (haver, troca ou reembolso) — muda na F4.5.'::text;
    end if;
  end if;
  -- 04/11/2026 ABATER-DIVIDA na entrada única (caso DEV-2374): B2B parcial com título em aberto abate na parcela; crédito/reembolso só sobre o pago.
  if v_ok_esteira and v_rpc = 'registrar_devolucao_parcial' then
    if coalesce(p_desfecho,'') not in ('abater_divida','haver','troca','reembolso') then
      v_pend := v_pend || 'B2B exige o desfecho na abertura (abater dívida, haver, troca ou reembolso).'::text;
    end if;
    v_b2b := public.fn_devolucao_haver_disponivel_b2b(p_pedido_id);
    if p_desfecho in ('haver','reembolso') and (v_b2b->>'aberto')::numeric > 0 then
      v_pend := v_pend || ('Pedido com R$ ' || to_char((v_b2b->>'aberto')::numeric,'FM999G999D00') || ' em aberto: use abater dívida. Crédito/reembolso só sobre o que já foi pago.');
    end if;
    if p_desfecho = 'abater_divida' and v_valor > 0 then
      select t.id, t.numero_titulo, coalesce(t.valor_atual, t.valor_bruto), t.data_vencimento_atual
        into v_tit_id, v_tit_num, v_tit_saldo, v_tit_venc
        from titulo_a_receber t
       where t.pedido_id = p_pedido_id and t.status = 'aberto'
         and coalesce(t.boleto_status,'pendente') in ('pendente','registrado','vencido','rejeitado')
         and coalesce(t.valor_atual, t.valor_bruto) > v_valor
         and t.data_vencimento_atual > current_date
       order by t.data_vencimento_atual, t.numero_titulo limit 1;
      if v_tit_id is null then
        v_pend := v_pend || ('Abater dívida: nenhuma parcela em aberto com vencimento futuro e saldo maior que R$ ' || to_char(v_valor,'FM999G999D00') || '.');
      end if;
    end if;
  end if;
  if v_ok_esteira and v_rpc = 'registrar_devolucao_b2c' and p_desfecho is not null
     and p_desfecho not in ('haver','troca','reembolso','nenhum') then
    v_pend := v_pend || 'Desfecho B2C inválido (reembolso, troca, haver ou nenhum).'::text;
  end if;
  -- 04/12/2026 Site SP com NF: crédito (haver) | reembolso | a definir (nenhum). Total sem desfecho = reembolso.
  if v_ok_esteira and v_rpc = 'vd_abrir_cancelamento_com_nf' then
    if coalesce(p_desfecho, case when p_tipo = 'total' then 'reembolso' end, '') not in ('haver','reembolso','nenhum','sem_ressarcimento') then
      v_pend := v_pend || 'Site SP: informe o desfecho — crédito para outro pedido (haver), reembolso ou a definir.'::text;
    elsif coalesce(p_desfecho,'reembolso') = 'haver' then
      v_nota := ' Crédito (haver) nasce na conferência do retorno; administrador pode liberar antes.';
    elsif coalesce(p_desfecho,'reembolso') = 'reembolso' and p_tipo = 'parcial' then
      v_nota := ' Reembolso só do valor dos itens (frete não volta).'
        || case when exists (select 1 from pedidos where id = p_pedido_id and forma_solicitada in ('cartao','cartao_credito'))
                then ' Pago no cartão: estorno parcial não é automático — o Financeiro devolve por PIX.' else '' end;
    end if;
  end if;

  -- 10/12/2026 CANCEL-BONIFICADO: Site SP com NF sem pagamento (bonificação) -> só "a definir", sem reembolso nem crédito.
  if v_ok_esteira and v_rpc = 'vd_abrir_cancelamento_com_nf'
     and not exists (select 1 from provisao_recebimento where pedido_id = p_pedido_id and pago_em is not null) then
    if coalesce(p_desfecho, 'reembolso') not in ('nenhum','sem_ressarcimento') then
      v_pend := v_pend || 'Pedido sem pagamento (bonificação): use o desfecho "Sem ressarcimento" — não há reembolso nem crédito.'::text;
    else
      v_nota := ' Pedido sem pagamento (bonificação): cancela com valor R$ 0, sem reembolso nem crédito, e o pedido é cancelado.';
    end if;
  end if;

  -- 4) roteamento financeiro dentro da esteira
  if v_canal = 'site_sp' and v_rpc = 'cancelar_pedido' then
    select exists(select 1 from provisao_recebimento where pedido_id = p_pedido_id and pago_em is not null) into v_pago;
    if v_pago then v_rpc := 'vd_solicitar_devolucao'; end if;   -- Site SP pago antes da NF: reembolso
  end if;
  if v_rpc = 'cancelar_pedido' and (m->>'xpm_enviado')::boolean then
    v_complementares := v_complementares || 'cancelar-expedicao-xpm'::text;
  end if;
  v_fiscal := case when v_momento = 'nf_nao_expedida' then 'nota_credito' else 'nf_devolucao' end;

  if p_dry_run or cardinality(v_pend) > 0 then
    return jsonb_build_object(
      'ok', true, 'executado', false, 'pode_executar', cardinality(v_pend) = 0,
      'pedido', m->>'id_externo', 'canal', v_canal, 'momento', v_momento, 'momento_rotulo', m->>'momento_rotulo',
      'tipo', p_tipo, 'esteira', e->>'esteira', 'esteira_rotulo', e->>'rotulo', 'rpc', v_rpc,
      'o_que_acontece', (e->>'o_que_acontece') || coalesce(v_nota, ''), 'pendencias', to_jsonb(v_pend),
      'itens', case when p_tipo = 'parcial' then v_itens end,
      'valor_itens', case when p_tipo = 'parcial' then v_valor end,
      'parcela_abater', case when v_tit_id is not null then jsonb_build_object('titulo_id', v_tit_id, 'numero', v_tit_num, 'saldo_atual', v_tit_saldo, 'novo_valor', v_tit_saldo - v_valor, 'vencimento', v_tit_venc) end,
      'nf', m->'nf', 'devolucao_aberta', m->'devolucao_aberta',
      'acoes_complementares', to_jsonb(v_complementares));
  end if;

  -- 5) execução: a RPC existente faz o trabalho
  case v_rpc
    when 'cancelar_pedido' then
      -- TRAVA-NF (27/10/2026): no momento nf_nao_expedida cancela com a flag fiscal e abre a devolução
      -- sem retorno físico da NF (o SNCF gera a NF de entrada no Bling pela Mesa).
      v_res := to_jsonb(public.cancelar_pedido(p_pedido_id, p_motivo, v_momento = 'nf_nao_expedida'));
      if v_momento = 'nf_nao_expedida' and m->'nf'->>'id' is not null then
        v_res := v_res || jsonb_build_object('devolucao',
          public.abrir_devolucao_nf_nao_expedida((m->'nf'->>'id')::uuid, p_motivo));
      end if;
    when 'abrir_devolucao_nf_nao_expedida' then
      v_res := public.abrir_devolucao_nf_nao_expedida((m->'nf'->>'id')::uuid, p_motivo);
    when 'vd_solicitar_devolucao' then
      v_res := to_jsonb(public.vd_solicitar_devolucao(p_pedido_id, p_motivo, coalesce(p_desfecho, 'reembolso')));
    when 'vd_abrir_cancelamento_com_nf' then
      v_res := to_jsonb(public.vd_abrir_cancelamento_com_nf(p_pedido_id, p_motivo, null,
                 case when p_tipo = 'parcial' then v_itens end, coalesce(p_desfecho, 'reembolso'), p_motivo_codigo));
    when 'registrar_devolucao_b2c' then
      v_res := to_jsonb(public.registrar_devolucao_b2c(
                 m->>'shopify_id', p_motivo, p_motivo_codigo, coalesce(p_desfecho, 'nenhum'),
                 case when p_tipo = 'parcial' then v_valor end, null,
                 case when p_tipo = 'parcial' then v_itens end));
    when 'registrar_devolucao_pedido' then
      v_res := to_jsonb(public.registrar_devolucao_pedido(p_pedido_id, null, p_motivo, p_desfecho = 'haver', p_motivo_codigo));
    when 'registrar_devolucao_parcial' then
      v_res := to_jsonb(public.registrar_devolucao_parcial(p_pedido_id, v_valor, null, p_motivo, p_desfecho,
                 v_tit_id, null, p_motivo_codigo, v_itens, v_fiscal));
    else
      raise exception 'Esteira % sem execução no orquestrador.', coalesce(v_rpc, e->>'esteira');
  end case;

  return jsonb_build_object('ok', true, 'executado', true, 'pedido', m->>'id_externo', 'canal', v_canal,
    'momento', v_momento, 'esteira', e->>'esteira', 'rpc', v_rpc, 'resultado', v_res,
    'acoes_complementares', to_jsonb(v_complementares));
end $function$;

CREATE OR REPLACE FUNCTION public.decidir_desfecho_devolucao(p_devolucao_id uuid, p_desfecho text, p_motivo text DEFAULT NULL::text, p_titulo_abater uuid DEFAULT NULL::uuid, p_nova_data date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d record; v_enc jsonb; v_b2b jsonb;
  v_t record; v_valor numeric; v_novo numeric; v_data date; v_reemissao jsonb; v_abate jsonb; v_obs text;
begin
  if auth.uid() is not null and not usuario_tem_acao('acao.pedido_devolver') then raise exception 'Sem permissao (acao.pedido_devolver).'; end if;
  if p_desfecho not in ('reembolso','reenvio','haver','troca','abater_divida','sem_ressarcimento') then raise exception 'Desfecho inválido: % (reembolso, reenvio, haver, troca, abater_divida ou sem_ressarcimento)', p_desfecho; end if;
  select * into d from devolucao where id = p_devolucao_id for update;
  if d.id is null then raise exception 'Devolução não encontrada.'; end if;
  if d.status in ('encerrada','cancelada') then raise exception 'Devolução % já %.', d.numero, d.status; end if;
  if d.desfecho <> 'nenhum' then raise exception 'Devolução % já tem desfecho %.', d.numero, d.desfecho; end if;

  -- 11/12/2026 CANCEL-BONIFICADO: sem ressarcimento só quando nada foi pago no pedido.
  if p_desfecho = 'sem_ressarcimento' then
    if d.pedido_id is null then raise exception 'Sem ressarcimento exige devolução ligada a um pedido.'; end if;
    if d.canal = 'b2b' then
      if coalesce((public.fn_devolucao_haver_disponivel_b2b(d.pedido_id)->>'pago')::numeric, 0) > 0 then
        raise exception 'Sem ressarcimento só vale quando nada foi pago — o pedido tem pagamento registrado.'; end if;
    elsif exists (select 1 from provisao_recebimento where pedido_id = d.pedido_id and pago_em is not null) then
      raise exception 'Sem ressarcimento só vale quando nada foi pago — o pedido tem pagamento registrado.';
    end if;
  end if;

  -- 27/10/2026 CRÉDITO-SÓ-SOBRE-O-PAGO (B2B): título em aberto → abater dívida; nada pago → sem crédito.
  if p_desfecho in ('haver','reembolso') and d.canal = 'b2b' and d.pedido_id is not null then
    v_b2b := public.fn_devolucao_haver_disponivel_b2b(d.pedido_id);
    if (v_b2b->>'aberto')::numeric > 0 then
      raise exception 'Crédito só sobre o que foi pago — o pedido tem título em aberto (R$ %). Use abater dívida.', v_b2b->>'aberto';
    end if;
    if (v_b2b->>'disponivel')::numeric <= 0 then
      raise exception 'Crédito só sobre o que foi pago — pago R$ %, já creditado R$ %. Nada a creditar.', v_b2b->>'pago', v_b2b->>'ja_creditado';
    end if;
  end if;

  if p_desfecho = 'abater_divida' then
    if p_titulo_abater is null then raise exception 'Informe a parcela (título) da qual o valor será abatido.'; end if;
    v_valor := d.valor_credito;
    if v_valor is null or v_valor <= 0 then raise exception 'Devolução % sem valor a abater.', d.numero; end if;
    select id, numero_titulo, status, boleto_status, conta_id, coalesce(valor_atual, valor_bruto) as saldo, data_vencimento_atual
      into v_t from public.titulo_a_receber where id = p_titulo_abater and pedido_id = d.pedido_id for update;
    if not found then raise exception 'Parcela não encontrada neste pedido.'; end if;
    if v_t.status = 'pago' then
      raise exception 'Parcela % já está paga — não há dívida para abater (use haver, troca ou reembolso).', v_t.numero_titulo;
    end if;
    if v_t.status in ('cancelado','cancelado_recuperacao','devolvido','baixado_por_perda') then
      raise exception 'Parcela % está encerrada (status %).', v_t.numero_titulo, v_t.status;
    end if;
    if v_valor >= v_t.saldo then
      raise exception 'Valor a abater (R$ %) zera ou excede a parcela % (R$ %). Escolha outra parcela ou use haver/reembolso.',
        to_char(v_valor,'FM999G999D00'), v_t.numero_titulo, to_char(v_t.saldo,'FM999G999D00');
    end if;
    v_novo := v_t.saldo - v_valor;
    if v_t.boleto_status is null or v_t.boleto_status = 'pendente' then
      update public.titulo_a_receber set valor_desconto = valor_desconto + v_valor, updated_at = now() where id = v_t.id;
      update public.contas_pagar_receber set valor = v_novo, updated_at = now()
       where id = v_t.conta_id and status not in ('pago','conciliado','cancelado');
      v_abate := jsonb_build_object('modo','desconto_aplicado_direto','aplicado_agora',true,'novo_valor',v_novo,'numero_titulo',v_t.numero_titulo);
    elsif v_t.boleto_status in ('registrado','vencido','rejeitado') then
      v_data := coalesce(p_nova_data, v_t.data_vencimento_atual);
      if v_data <= current_date then
        raise exception 'O vencimento da parcela % já passou (%). Informe uma nova data futura para o boleto reemitido.',
          v_t.numero_titulo, to_char(v_t.data_vencimento_atual,'DD/MM/YYYY');
      end if;
      v_reemissao := public.solicitar_reemissao_boleto(v_t.id, v_data, v_novo, 'Abatimento de devolução parcial: '||coalesce(p_motivo, d.motivo_texto, d.numero));
      v_abate := jsonb_build_object('modo','baixa_e_reemissao','aplicado_agora',false,'novo_valor',v_novo,'nova_data',v_data,'reemissao',v_reemissao,'numero_titulo',v_t.numero_titulo);
    else
      raise exception 'Boleto da parcela % está em "%" — aguarde a conclusão antes de abater.', v_t.numero_titulo, v_t.boleto_status;
    end if;
    v_obs := ' · parcela '||v_t.numero_titulo||' R$ '||to_char(v_t.saldo,'FM999G999D00')||' → R$ '||to_char(v_novo,'FM999G999D00')
      ||case when (v_abate->>'aplicado_agora')::boolean then ' (desconto aplicado)' else ' (baixa e reemissão '||to_char(v_data,'DD/MM/YYYY')||')' end;
  end if;

  update devolucao set desfecho = p_desfecho, observacao = coalesce(observacao,'') || E'\n' || to_char(now(),'DD/MM/YYYY HH24:MI') || ' · desfecho ' || p_desfecho || coalesce(v_obs,'') || coalesce(' · '||p_motivo,'') where id = d.id;
  insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  select d.pedido_id, 'devolucao', d.numero||' · desfecho decidido: '||p_desfecho||coalesce(v_obs,'')||coalesce(' · '||p_motivo,''),
         jsonb_build_object('devolucao_id', d.id, 'desfecho', p_desfecho, 'numero_titulo', v_abate->>'numero_titulo', 'abate', v_abate), false where d.pedido_id is not null;
  begin v_enc := public.fn_devolucao_avaliar_encerramento(d.id); exception when others then v_enc := jsonb_build_object('erro', sqlerrm); end;
  return jsonb_build_object('ok', true, 'devolucao', d.numero, 'desfecho', p_desfecho, 'abate', v_abate, 'encerramento', v_enc);
end $function$;