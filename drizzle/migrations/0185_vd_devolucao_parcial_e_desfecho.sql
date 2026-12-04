SET LOCAL lock_timeout = '3s';

-- =====================================================================
-- VD-DEVOLUCAO-PARCIAL-E-DESFECHO (04/12/2026, decisao Flavio)
-- Site SP: devolucao com NF aceita ITENS (parcial) e DESFECHO (haver | reembolso | nenhum).
-- Credito/troca NAO abre reembolso (furo do DEV-SP-VD-0170). Credito nasce na conferencia;
-- administrador pode liberar antes (devolucao_liberar_credito).
-- =====================================================================

-- 1) Liberacao antecipada do credito (estado no banco)
ALTER TABLE public.devolucao
  ADD COLUMN IF NOT EXISTS credito_liberado_em timestamptz,
  ADD COLUMN IF NOT EXISTS credito_liberado_por uuid,
  ADD COLUMN IF NOT EXISTS credito_liberado_motivo text;

-- 2) Reembolso do Site SP nasce de um lugar so (idempotente)
CREATE OR REPLACE FUNCTION public.fn_devolucao_site_sp_abrir_reembolso(p_devolucao_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE d record; v_forma text; v_meio text; v_charge text; v_id uuid; v_nota text := '';
BEGIN
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.canal <> 'site_sp' OR d.pedido_id IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM vd_devolucao
   WHERE devolucao_id = d.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou','concluida')
   ORDER BY solicitado_em DESC LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF coalesce(d.valor_credito, 0) <= 0 THEN RAISE EXCEPTION 'Devolução % sem valor para reembolsar.', d.numero; END IF;
  SELECT forma_solicitada INTO v_forma FROM pedidos WHERE id = d.pedido_id;
  v_meio := CASE WHEN v_forma IN ('cartao','cartao_credito') THEN 'cartao' ELSE 'pix' END;
  IF v_meio = 'cartao' AND d.tipo = 'parcial' THEN
    -- safrapay-estorno cancela a cobranca INTEIRA: parcial no cartao nunca vai para o estorno automatico.
    v_meio := 'pix';
    v_nota := ' · pago no cartão: estorno parcial não é automático — devolver por PIX';
  ELSIF v_meio = 'cartao' THEN
    SELECT charge_id INTO v_charge FROM pagamento_link
     WHERE pedido_id = d.pedido_id AND status = 'pago' AND charge_id IS NOT NULL ORDER BY pago_em DESC NULLS LAST LIMIT 1;
  END IF;
  INSERT INTO vd_devolucao (pedido_id, meio, valor, motivo_solicitacao, solicitado_por, charge_id, devolucao_id, desfecho)
  VALUES (d.pedido_id, v_meio, d.valor_credito, d.motivo_texto || v_nota, coalesce(auth.uid(), d.criado_por), v_charge, d.id, 'reembolso')
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public.fn_devolucao_site_sp_abrir_reembolso(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_site_sp_abrir_reembolso(uuid) TO service_role;

-- 3) Desfecho mudou no Site SP -> o reembolso acompanha (fecha o furo "credito + PIX pendente")
CREATE OR REPLACE FUNCTION public.fn_trg_devolucao_site_sp_reembolso()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF OLD.desfecho = 'reembolso' AND NEW.desfecho IS DISTINCT FROM 'reembolso' THEN
    IF EXISTS (SELECT 1 FROM vd_devolucao WHERE devolucao_id = NEW.id AND desfecho = 'reembolso' AND status = 'concluida') THEN
      RAISE EXCEPTION 'Devolução %: reembolso já executado — não é possível trocar o desfecho.', NEW.numero;
    END IF;
    IF EXISTS (SELECT 1 FROM vd_devolucao WHERE devolucao_id = NEW.id AND desfecho = 'reembolso' AND status IN ('aprovada','estorno_enviado')) THEN
      RAISE EXCEPTION 'Devolução %: estorno no cartão em andamento — aguarde a conclusão antes de trocar o desfecho.', NEW.numero;
    END IF;
    UPDATE vd_devolucao
       SET status = 'recusada', decidido_em = now(), atualizado_em = now(),
           motivo_decisao = coalesce(motivo_decisao || ' · ', '') || 'Desfecho trocado para ' || coalesce(NEW.desfecho, '?') || ' — reembolso cancelado, não pagar.'
     WHERE devolucao_id = NEW.id AND desfecho = 'reembolso' AND status IN ('solicitada','aguardando_devolucao','falhou');
  ELSIF NEW.desfecho = 'reembolso' AND NEW.status NOT IN ('encerrada','cancelada') THEN
    PERFORM public.fn_devolucao_site_sp_abrir_reembolso(NEW.id);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn_trg_devolucao_site_sp_reembolso() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_devolucao_site_sp_reembolso ON public.devolucao;
CREATE TRIGGER trg_devolucao_site_sp_reembolso
  AFTER UPDATE OF desfecho ON public.devolucao
  FOR EACH ROW
  WHEN (NEW.canal = 'site_sp' AND NEW.desfecho IS DISTINCT FROM OLD.desfecho)
  EXECUTE FUNCTION public.fn_trg_devolucao_site_sp_reembolso();

-- 4) Abertura da devolucao com NF do Site SP: total ou parcial, com desfecho
DROP FUNCTION IF EXISTS public.vd_abrir_cancelamento_com_nf(uuid, text, boolean);
CREATE FUNCTION public.vd_abrir_cancelamento_com_nf(
  p_pedido_id uuid, p_motivo text, p_produto_saiu boolean DEFAULT NULL::boolean,
  p_itens jsonb DEFAULT NULL::jsonb, p_desfecho text DEFAULT 'reembolso'::text, p_motivo_codigo text DEFAULT NULL::text)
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
  IF coalesce(p_desfecho,'') NOT IN ('reembolso','haver','nenhum') THEN
    RAISE EXCEPTION 'Desfecho deve ser reembolso, haver (crédito) ou nenhum (a definir).' USING ERRCODE = '22023'; END IF;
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
  IF v_pago <= 0 THEN RAISE EXCEPTION 'Pedido % sem pagamento registrado.', v.id_externo; END IF;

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
    IF v_valor <= 0 THEN RAISE EXCEPTION 'Devolução parcial sem valor.'; END IF;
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
    SELECT v_dev, s->>'sku', s->>'descricao', (s->'quantidade')::numeric, (s->>'valor_unitario')::numeric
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
                          ELSE ' · desfecho a definir (R$ ' || to_char(v_valor, 'FM999G990D00') || ')' END,
          jsonb_build_object('devolucao_id', v_dev, 'devolucao_numero', v_num, 'reembolso_id', v_vd, 'fiscal_acao', v_fiscal,
                             'tipo', v_tipo, 'desfecho', p_desfecho, 'valor', v_valor,
                             'produto_sao', v_saiu, 'nf_original', v_nf.numero, 'titulos_devolvidos', v_tit, 'por', v_uid), false);
  RETURN jsonb_build_object('ok', true, 'devolucao_id', v_dev, 'devolucao_numero', v_num, 'reembolso_id', v_vd,
    'meio', (SELECT meio FROM vd_devolucao WHERE id = v_vd),
    'tipo', v_tipo, 'desfecho', p_desfecho,
    'valor', v_valor, 'fiscal_acao', v_fiscal, 'produto_saiu', v_saiu, 'nf_numero', v_nf.numero,
    'prazo_cancelar_nf', CASE WHEN v_fiscal = 'cancelar_nf' THEN v_nf.autorizada + interval '24 hours' END,
    'itens', v_itens, 'titulos_devolvidos', v_tit, 'bling', v_bling IS NOT NULL);
END $function$;
REVOKE ALL ON FUNCTION public.vd_abrir_cancelamento_com_nf(uuid, text, boolean, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vd_abrir_cancelamento_com_nf(uuid, text, boolean, jsonb, text, text) TO authenticated, service_role;

-- 5) Conclusao do reembolso: devolucao PARCIAL nao marca o pedido como Cancelado no Bling
CREATE OR REPLACE FUNCTION public.vd_concluir_devolucao(p_devolucao_id uuid, p_prova_tipo text, p_prova_ref text, p_obs text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- Fecha a devolucao VD. reembolso: prova (safrapay_estorno | pix_devolucao), haver do adiantamento marcado devolvido.
-- haver (22/10/2026): prova_tipo 'haver'; cancelar_pedido gera o haver do adiantamento e ele FICA disponivel (origem devolucao) para o proximo pedido.
-- COM NF (devolucao_id preenchido): o pedido nao e cancelado — o funil e o dono.
-- 04/12/2026: devolucao PARCIAL nao enfileira "Cancelado" no Bling (o pedido segue valido).
DECLARE v_uid uuid := auth.uid(); d record; v_ext text; v_c json; v_haver uuid; v_motivo text; v_enc jsonb; v_dias int;
BEGIN
  IF v_uid IS NOT NULL AND NOT public.usuario_tem_acao('acao.vd_devolucao_aprovar', v_uid) THEN RAISE EXCEPTION 'Sem permissao (acao.vd_devolucao_aprovada).' USING ERRCODE = '42501'; END IF;
  IF p_prova_tipo NOT IN ('safrapay_estorno','pix_devolucao','haver') THEN RAISE EXCEPTION 'Prova deve ser safrapay_estorno, pix_devolucao ou haver.' USING ERRCODE = '22023'; END IF;
  IF p_prova_tipo <> 'haver' AND length(btrim(coalesce(p_prova_ref,''))) < 6 THEN RAISE EXCEPTION 'Referencia da devolucao obrigatoria (E2E do PIX devolvido ou id do estorno).' USING ERRCODE = '22023'; END IF;
  SELECT * INTO d FROM vd_devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolucao nao encontrada.'; END IF;
  IF d.status = 'concluida' THEN RETURN jsonb_build_object('ok', true, 'idempotente', true, 'haver_id', d.haver_id); END IF;
  IF d.status NOT IN ('aprovada','aguardando_devolucao','estorno_enviado','falhou') THEN RAISE EXCEPTION 'Devolucao precisa estar aprovada (status %).', d.status; END IF;
  IF p_prova_tipo = 'haver' AND d.desfecho <> 'haver' THEN RAISE EXCEPTION 'Devolucao % e reembolso — prova haver nao vale.', d.id USING ERRCODE = '22023'; END IF;
  IF p_prova_tipo <> 'haver' AND ((d.meio = 'cartao' AND p_prova_tipo <> 'safrapay_estorno') OR (d.meio = 'pix' AND p_prova_tipo <> 'pix_devolucao')) THEN
    RAISE EXCEPTION 'Prova % nao corresponde ao meio %.', p_prova_tipo, d.meio USING ERRCODE = '22023'; END IF;
  SELECT id_externo INTO v_ext FROM pedidos WHERE id = d.pedido_id;
  v_motivo := CASE WHEN d.desfecho = 'haver' THEN 'Devolucao como credito (haver): ' ELSE 'Devolucao ao cliente (' || d.meio || '): ' END || d.motivo_solicitacao;

  IF d.devolucao_id IS NULL THEN
    v_c := public.cancelar_pedido(d.pedido_id, v_motivo);
    SELECT id INTO v_haver FROM haver_cliente WHERE origem_pedido_id = d.pedido_id AND origem = 'adiantamento' AND status IN ('disponivel','parcial') ORDER BY created_at DESC LIMIT 1;
    IF v_haver IS NULL THEN RAISE EXCEPTION 'Cancelamento do % nao gerou haver do adiantamento — verifique na Cobranca antes de concluir.', v_ext; END IF;
    IF d.desfecho = 'haver' THEN
      SELECT NULLIF(valor,'')::int INTO v_dias FROM parametros WHERE categoria='dias_validade_haver' AND ativo LIMIT 1;
      UPDATE haver_cliente SET origem = 'devolucao', data_expiracao = current_date + coalesce(v_dias,180),
             origem_descricao = 'Crédito de devolução do pedido '||v_ext||' (Site SP)', motivo = d.motivo_solicitacao, updated_at = now() WHERE id = v_haver;
    ELSE
      PERFORM public.marcar_haver_devolucao(v_haver, 'Devolvido ao cliente — ' || p_prova_tipo || ' ' || btrim(p_prova_ref) || coalesce(' · ' || nullif(btrim(p_obs),''), ''));
    END IF;
  END IF;

  UPDATE vd_devolucao SET status = 'concluida', prova_tipo = p_prova_tipo, prova_ref = coalesce(nullif(btrim(p_prova_ref),''), 'haver'), haver_id = v_haver,
         concluido_em = now(), erro = NULL, atualizado_em = now() WHERE id = d.id;
  IF d.devolucao_id IS NULL OR NOT EXISTS (SELECT 1 FROM devolucao WHERE id = d.devolucao_id AND tipo = 'parcial') THEN
    PERFORM public.fn_bling_situacao_enfileirar(d.pedido_id, 'Cancelado', v_motivo);
  END IF;
  IF d.devolucao_id IS NOT NULL THEN
    UPDATE devolucao SET desfecho = d.desfecho, valor_credito = d.valor, haver_id = coalesce(haver_id, v_haver) WHERE id = d.devolucao_id;
    BEGIN v_enc := to_jsonb(public.fn_devolucao_avaliar_encerramento(d.devolucao_id)); EXCEPTION WHEN OTHERS THEN v_enc := jsonb_build_object('erro', SQLERRM); END;
  END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (d.pedido_id, 'alterado',
    CASE WHEN d.desfecho = 'haver' THEN 'Devolução concluída como crédito: R$ ' || d.valor || ' disponíveis para o cliente'
         ELSE 'Reembolso concluído: R$ ' || d.valor || ' devolvidos (' || p_prova_tipo || ' ' || btrim(p_prova_ref) || ')' END,
    jsonb_build_object('devolucao_id', d.id, 'funil_devolucao_id', d.devolucao_id, 'haver_id', v_haver, 'desfecho', d.desfecho, 'prova_tipo', p_prova_tipo, 'prova_ref', p_prova_ref, 'por', v_uid), v_uid IS NULL);
  RETURN jsonb_build_object('ok', true, 'status', 'concluida', 'desfecho', d.desfecho, 'haver_id', v_haver, 'cancelamento', v_c, 'encerramento_funil', v_enc);
END $function$;

-- 6) Haver: nasce na conferencia; no Site SP o administrador pode liberar antes
CREATE OR REPLACE FUNCTION public.fn_devolucao_gerar_haver(p_devolucao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  d record; v_parceiro uuid; v_pedido uuid; v_ref text; v_valor numeric; v_dias int; v_haver uuid; v_conferida boolean;
  v_b2b jsonb; v_limitado boolean := false; v_liberado boolean := false;
begin
  -- HAVER-NASCE-DA-CONFERÊNCIA (27/10/2026): desfecho haver vira crédito do cliente, em qualquer canal,
  -- quando a conferência fecha. Idempotente. B2B: crédito ≤ pago − já creditado (CRÉDITO-SÓ-SOBRE-O-PAGO).
  -- 04/12/2026 LIBERAR-AGORA (Site SP): com credito_liberado_em preenchido (devolucao_liberar_credito, admin),
  -- o crédito nasce antes da conferência; a devolução segue aberta até o produto voltar.
  select * into d from devolucao where id = p_devolucao_id for update;
  if d.id is null then raise exception 'Devolução não encontrada.'; end if;
  if d.haver_id is not null then
    return jsonb_build_object('ok', true, 'idempotente', true, 'haver_id', d.haver_id);
  end if;
  if d.desfecho <> 'haver' then
    raise exception 'Devolução % tem desfecho %, não haver.', d.numero, d.desfecho;
  end if;
  select e4_conferida into v_conferida from vw_devolucao_funil where id = d.id;
  if not coalesce(v_conferida, false) then
    if d.canal = 'site_sp' and d.criado_em is not null then
      v_liberado := true;
    else
      return jsonb_build_object('ok', false, 'aguardando', 'conferencia', 'devolucao', d.numero);
    end if;
  end if;

  v_pedido := d.pedido_id;
  if v_pedido is null and d.shopify_pedido_id is not null then
    select g.pedido_id into v_pedido from vw_gestao_b2c_pedido g where g.shopify_id::text = d.shopify_pedido_id limit 1;
  end if;
  select p.parceiro_id, p.id_externo into v_parceiro, v_ref from pedidos p where p.id = v_pedido;
  v_parceiro := coalesce(d.parceiro_id, v_parceiro);
  if v_parceiro is null then
    raise exception 'Devolução % sem cliente identificado: não há a quem dar o crédito.', d.numero;
  end if;

  v_valor := nullif(d.valor_credito, 0);
  if v_valor is null then
    select round(sum(i.qtd_declarada * i.valor_unitario), 2) into v_valor from devolucao_item i where i.devolucao_id = d.id;
  end if;
  if coalesce(v_valor, 0) <= 0 then
    raise exception 'Devolução % sem valor para o crédito.', d.numero;
  end if;

  if d.canal = 'b2b' then
    v_b2b := public.fn_devolucao_haver_disponivel_b2b(v_pedido);
    if (v_b2b->>'disponivel')::numeric <= 0 then
      raise exception 'Crédito só sobre o que foi pago: pedido % tem pago R$ %, já creditado R$ %. Use abater dívida.',
        coalesce(v_ref, '?'), v_b2b->>'pago', v_b2b->>'ja_creditado';
    end if;
    if v_valor > (v_b2b->>'disponivel')::numeric then
      v_valor := (v_b2b->>'disponivel')::numeric; v_limitado := true;
    end if;
  end if;

  select nullif(valor,'')::int into v_dias from parametros where categoria = 'dias_validade_haver' and ativo limit 1;

  insert into haver_cliente (parceiro_id, valor, saldo, status, origem, origem_pedido_id, origem_descricao,
                             data_expiracao, motivo, created_by)
  values (v_parceiro, v_valor, v_valor, 'disponivel', 'devolucao', v_pedido,
          'Crédito da devolução ' || d.numero || coalesce(' · pedido ' || v_ref, ''),
          current_date + coalesce(v_dias, 180), coalesce(d.motivo_texto, 'Devolução ' || d.numero), auth.uid())
  returning id into v_haver;

  update devolucao set haver_id = v_haver, parceiro_id = coalesce(parceiro_id, v_parceiro) where id = d.id;

  insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  select v_pedido, 'devolucao', d.numero || ' · crédito gerado: R$ ' || to_char(v_valor, 'FM999G990D00')
           || case when v_limitado then ' (limitado ao valor pago)' else '' end
           || case when v_liberado then ' (liberado antes da conferência)' else '' end,
         jsonb_build_object('devolucao_id', d.id, 'haver_id', v_haver, 'valor', v_valor, 'limitado_ao_pago', v_limitado,
                            'liberado_antes_da_conferencia', v_liberado),
         auth.uid() is null
   where v_pedido is not null;

  return jsonb_build_object('ok', true, 'haver_id', v_haver, 'valor', v_valor, 'limitado_ao_pago', v_limitado,
                            'liberado_antes_da_conferencia', v_liberado,
                            'parceiro_id', v_parceiro, 'validade', current_date + coalesce(v_dias, 180));
end $function$;

CREATE OR REPLACE FUNCTION public.devolucao_liberar_credito(p_devolucao_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- LIBERAR-AGORA (04/12/2026, decisao Flavio): credito de devolucao do Site SP antes da conferencia. So administrador.
DECLARE d record; v_nome text; v jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.fn_eh_admin_devolucao() THEN
    RAISE EXCEPTION 'Só administrador pode liberar o crédito antes da conferência.' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 5 THEN RAISE EXCEPTION 'Motivo obrigatório (mínimo 5 caracteres).' USING ERRCODE = '22023'; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução % já %.', d.numero, d.status; END IF;
  IF d.canal <> 'site_sp' THEN RAISE EXCEPTION 'Liberação antes da conferência só vale para devolução do Site SP.'; END IF;
  IF d.desfecho <> 'haver' THEN RAISE EXCEPTION 'Devolução % tem desfecho % — só crédito (haver) pode ser liberado.', d.numero, d.desfecho; END IF;
  IF d.haver_id IS NOT NULL THEN RAISE EXCEPTION 'Devolução %: crédito já gerado.', d.numero; END IF;
  SELECT full_name INTO v_nome FROM profiles WHERE id = auth.uid();
  UPDATE devolucao
     SET credito_liberado_em = now(), credito_liberado_por = auth.uid(), credito_liberado_motivo = btrim(p_motivo),
         observacao = coalesce(observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')
                      || ' · crédito liberado antes da conferência por ' || coalesce(v_nome, auth.uid()::text, 'sistema') || ' · ' || btrim(p_motivo)
   WHERE id = d.id;
  v := public.fn_devolucao_gerar_haver(d.id);
  IF NOT coalesce((v->>'ok')::boolean, false) THEN
    RAISE EXCEPTION 'Crédito não gerado para %: %', d.numero, v::text;
  END IF;
  RETURN v || jsonb_build_object('devolucao', d.numero);
END $function$;
REVOKE ALL ON FUNCTION public.devolucao_liberar_credito(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.devolucao_liberar_credito(uuid, text) TO authenticated, service_role;

-- 7) Entrada unica: Site SP com NF passa itens, desfecho e motivo classificado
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
  elsif not (e->'implementado')::boolean then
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
    if coalesce(p_desfecho, case when p_tipo = 'total' then 'reembolso' end, '') not in ('haver','reembolso','nenhum') then
      v_pend := v_pend || 'Site SP: informe o desfecho — crédito para outro pedido (haver), reembolso ou a definir.'::text;
    elsif coalesce(p_desfecho,'reembolso') = 'haver' then
      v_nota := ' Crédito (haver) nasce na conferência do retorno; administrador pode liberar antes.';
    elsif coalesce(p_desenvolvimento,'reembolso') = 'reembolso' and p_tipo = 'parcial' then
      v_nota := ' Reembolso só do valor dos itens (frete não volta).'
        || case when exists (select 1 from pedidos where id = p_pedido_id and forma_solicitada in ('cartao','cartao_credito'))
                then ' Pago no cartão: estorno parcial não é automático — o Financeiro devolve por PIX.' else '' end;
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
      v_res := to_jsonb(public.cancelar_pedido(p_pedido_id真的很, v_momento = 'nf_nao_expedida'));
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

-- 8) Matriz: parcial do Site SP passa a existir
UPDATE public.cancelamento_esteira
   SET implementado = true, rpc_alvo = 'vd_abrir_cancelamento_com_nf', lacuna = NULL,
       o_que_acontece = 'Só os itens declarados voltam ao Site SP → conferida → NF de devolução dos itens → crédito (haver) ou reembolso do valor dos itens.'
 WHERE canal = 'site_sp' AND momento = 'entregue' AND tipo = 'parcial';
UPDATE public.cancelamento_esteira
   SET o_que_acontece = 'Esteira completa: retorno ao Site SP → conferida → NF de devolução → crédito (haver) ou estorno Safrapay/PIX.'
 WHERE canal = 'site_sp' AND momento = 'entregue' AND tipo = 'total';