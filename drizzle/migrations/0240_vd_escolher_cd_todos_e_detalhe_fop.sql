SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_trg_vd_enfileira_descida()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- VENDA DIRETA SP: pedido pago entra na fila de descida B2C (origem SNCF) com loja/centro resolvidos.
-- D2 (29/09/2026): sem reserva antes do pagamento; ao pagar, se faltar saldo no Site SP, marca atencao (nao bloqueia).
-- 17/11/2026 VD-SAI-DE-SC: VD de CD armazem de terceiro (XPM) em pre_separacao sem expedicao -> fila da XPM SEM NF.
-- 19/11/2026 VD-ESCOLHER-CD (decisao Flavio): VD pago/bonificado que sai do Site SP COM DESPACHO (sedex/pac/frete_fetely)
--   nasce em 'aguardando_destino' (fase Escolher CD) e so desce ao Bling depois de fn_vd_escolher_cd.
--   Retirada, balcao, Show Room e Evento seguem direto (nao tem como sair de SC).
DECLARE v_loja bigint; v_ins int; v_falta jsonb; v_modal text; v_fase boolean; v_sug text; v_status text;
BEGIN
  IF NEW.origem = 'venda_direta' AND NEW.estagio = 'pre_separacao' AND OLD.estagio IS DISTINCT FROM NEW.estagio
     AND NEW.xpm_expedicao_codigo IS NULL AND NEW.cancelado_em IS NULL AND public.fn_centro_armazem_terceiro(NEW.origem_centro_id) THEN
    IF NOT EXISTS (SELECT 1 FROM xpm_pedido_fila_b2c WHERE pedido_id = NEW.id AND nf_id IS NULL AND status <> 'erro') THEN
      INSERT INTO xpm_pedido_fila_b2c (nf_id, shopify_id, pedido_id, status) VALUES (NULL, NEW.id_externo, NEW.id, 'pendente');
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
      VALUES (NEW.id, 'outro', OLD.estagio, NEW.estagio, 'Pago: sai da XPM SC — na fila de envio a XPM (separa antes da NF, volumes reais na NF).',
              jsonb_build_object('fila', 'xpm_pedido_fila_b2c', 'regua', 'B2B'), true);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.origem <> 'venda_direta' OR NEW.estagio <> 'pre_faturamento' OR OLD.estagio IS NOT DISTINCT FROM NEW.estagio THEN
    RETURN NEW;
  END IF;
  SELECT loja_bling_id INTO v_loja FROM centro_distribuicao WHERE id = NEW.origem_centro_id;

  v_modal := lower(coalesce(nullif(NEW.endereco_entrega->>'modal',''), nullif(NEW.endereco_entrega->>'modo',''), ''));
  v_fase := NEW.cancelado_em IS NULL
            AND EXISTS (SELECT 1 FROM centro_distribuicao c WHERE c.id = NEW.origem_centro_id AND c.codigo = 'SITE-SP')
            AND v_modal <> 'balcao'; -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: retirada e bonificacao/socio tambem passam pelo Escolher CD.
  v_status := CASE WHEN v_loja IS NULL OR v_fase THEN 'aguardando_destino' ELSE 'pendente' END;

  INSERT INTO bling_pedido_fila_b2c (pedido_id, order_name, status, tentativas, divergencia_tag,
                                     loja_bling_id_resolvida, centro_id_resolvido, cd_sugerido, cd_escolhido_em)
  VALUES (NEW.id, NEW.id_externo, v_status, 0, false,
          v_loja, NEW.origem_centro_id, CASE WHEN v_fase THEN 'SITE-SP' END, CASE WHEN v_fase THEN NULL ELSE now() END)
  ON CONFLICT (pedido_id) WHERE pedido_id IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS v_ins = ROW_COUNT;
  IF v_ins > 0 AND v_fase THEN
    SELECT cd_sugerido_efetivo INTO v_sug FROM vw_vd_sugestao_cd WHERE pedido_id = NEW.id;
    UPDATE bling_pedido_fila_b2c SET cd_sugerido = coalesce(v_sug, 'SITE-SP') WHERE pedido_id = NEW.id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
    VALUES (NEW.id, 'outro', OLD.estagio, NEW.estagio,
            'Pagamento confirmado: aguardando escolha do CD (sugerido ' || coalesce(v_sug,'SITE-SP') || ') antes de descer ao Bling.',
            jsonb_build_object('fila', 'bling_pedido_fila_b2c', 'status', 'aguardando_destino', 'cd_sugerido', v_sug), true);
  ELSIF v_ins > 0 THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
    VALUES (NEW.id, 'outro', OLD.estagio, NEW.estagio,
            'Pagamento confirmado: pedido na fila de descida ao Bling (loja ' || coalesce(v_loja::text,'NAO RESOLVIDA') || ')',
            jsonb_build_object('fila', 'bling_pedido_fila_b2c', 'loja_bling_id', v_loja), true);
  END IF;

  IF NOT v_fase THEN
    SELECT jsonb_agg(jsonb_build_object('sku', pi.sku, 'quantidade', pi.quantidade, 'saldo_site_sp', coalesce(ec.fiscal_sadio, 0)))
      INTO v_falta
    FROM pedido_itens pi
    LEFT JOIN vw_estoque_centro ec ON ec.sku = pi.sku AND ec.centro_id = NEW.origem_centro_id
    WHERE pi.pedido_id = NEW.id AND coalesce(ec.fiscal_sadio, 0) < pi.quantidade;
    IF v_falta IS NOT NULL THEN
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
      VALUES (NEW.id, 'atencao_marcada', NULL, NULL,
              'Pago SEM SALDO no ' || coalesce((SELECT rotulo_curto FROM centro_distribuicao WHERE id = NEW.origem_centro_id), 'CD') || ' para ' || jsonb_array_length(v_falta) || ' item(ns) — transferir (TRS) ou redirecionar antes da separação.',
              jsonb_build_object('faltando_site_sp', v_falta), true);
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_balcao_pedido_detalhe(p_fop_profile_id uuid, p_pedido_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: permissoes por fn_vd_permissoes_edicao (+ chave campos), CD/entrega atuais e saldo SP/SC por item.
-- B2C-EDICAO-COMERCIAL (29/11/2026): qualquer vendedor ativo edita ate o pagamento (eh_dono fica so informativo).
-- BALCAO EDICAO (27/10/2026): carrega o pedido para a tela de edicao + o que pode ser alterado no estagio.
DECLARE v_vend uuid; p record; g record; c record; v_dono boolean; v_pago boolean; v_dev boolean; v_it boolean; v_cli boolean;
  v_perm jsonb; v_skus text[]; v_sp jsonb; v_sc jsonb; v_sc_id uuid; v_itens jsonb; v_cd record;
BEGIN
  IF p_fop_profile_id IS NULL THEN RAISE EXCEPTION 'Vendedor do FOP obrigatorio.' USING ERRCODE='22023'; END IF;
  SELECT id INTO v_vend FROM vendedores WHERE fop_profile_id = p_fop_profile_id AND coalesce(ativo,true) LIMIT 1;
  IF v_vend IS NULL THEN RAISE EXCEPTION 'Vendedor do FOP nao encontrado.' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM pedidos WHERE id = p_pedido_id;
  IF p.id IS NULL OR p.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  SELECT * INTO g FROM vw_venda_direta_gestao WHERE id = p.id;
  SELECT * INTO c FROM parceiros_comerciais WHERE id = p.parceiro_id;
  v_dono := p.vendedor_id IS NOT DISTINCT FROM v_vend;
  v_pago := EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = p.id AND pago_em IS NOT NULL);
  v_dev  := EXISTS (SELECT 1 FROM vd_devolucao WHERE pedido_id = p.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou'));
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: permissoes pela janela unica (fn_vd_permissoes_edicao).
  v_perm := public.fn_vd_permissoes_edicao(p.id);
  v_it := coalesce((v_perm->'campos'->'itens'->>'pode')::boolean, false);
  v_cli := coalesce((v_perm->'campos'->'cliente'->>'pode')::boolean, false) AND p.parceiro_id IS NOT NULL;
  SELECT d.codigo, d.rotulo_curto INTO v_cd FROM centro_distribuicao d WHERE d.id = p.origem_centro_id;
  -- saldo por item: mesma fonte do balcao (vw_estoque_centro: SITE-SP e armazem de terceiro B2C), lido uma vez
  v_skus := ARRAY(SELECT DISTINCT e->>'sku' FROM jsonb_array_elements(coalesce(p.itens_json,'[]'::jsonb)) e WHERE e->>'sku' IS NOT NULL);
  SELECT d.id INTO v_sc_id FROM centro_distribuicao d JOIN centro_canal cc ON cc.centro_codigo = d.codigo AND cc.canal = 'B2C' AND cc.habilitado
   WHERE d.ativo AND d.vende AND d.tipo = 'armazem' AND d.poder_de_terceiro ORDER BY d.ordem LIMIT 1;
  SELECT coalesce(jsonb_object_agg(s.sku, s.tot), '{}'::jsonb) INTO v_sp
    FROM (SELECT x.sku, sum(x.disponivel) tot FROM vw_estoque_centro x WHERE x.sku = ANY(v_skus) AND x.centro = 'SITE-SP' GROUP BY x.sku) s;
  SELECT coalesce(jsonb_object_agg(s.sku, s.tot), '{}'::jsonb) INTO v_sc
    FROM (SELECT x.sku, sum(x.disponivel) tot FROM vw_estoque_centro x WHERE x.sku = ANY(v_skus) AND x.centro_id = v_sc_id GROUP BY x.sku) s;
  SELECT coalesce(jsonb_agg(e || jsonb_build_object(
           'disponivel', coalesce((v_sp->>(e->>'sku'))::numeric, 0),
           'disponivel_site_sp', coalesce((v_sp->>(e->>'sku'))::numeric, 0),
           'disponivel_sc', coalesce((v_sc->>(e->>'sku'))::numeric, 0)) ORDER BY o), '[]'::jsonb)
    INTO v_itens FROM jsonb_array_elements(coalesce(p.itens_json,'[]'::jsonb)) WITH ORDINALITY t(e, o);
  RETURN jsonb_build_object(
    'pedido', jsonb_build_object('id', p.id, 'id_externo', p.id_externo, 'estagio', p.estagio, 'situacao', g.situacao,
       'recebido_em', p.recebido_em, 'criado_em', p.recebido_em, 'valor_bruto', p.valor_bruto, 'valor_frete', p.valor_frete, 'valor_liquido', p.valor_liquido,
       'frete_tipo', p.frete_tipo, 'modal', g.modal, 'endereco_entrega', p.endereco_entrega, 'itens', v_itens,
       'cd', CASE WHEN v_cd.codigo IS NULL THEN NULL ELSE jsonb_build_object('codigo', v_cd.codigo, 'rotulo', v_cd.rotulo_curto) END,
       'entrega_atual', jsonb_build_object('modal', g.modal, 'transportadora_nome', g.transportadora_nome, 'servico', g.entrega_servico),
       'observacao', CASE
      WHEN p.instrucao_expedicao IS NOT NULL THEN 'EXPEDIÇÃO: ' || p.instrucao_expedicao ||
        CASE WHEN p.observacao_pedido IS NOT NULL THEN E'\n\n' || p.observacao_pedido ELSE '' END
      ELSE p.observacao_pedido END, 'pagamento', public.fn_vd_meio_atual(p.id), 'link_pagamento', g.link_pagamento,
       'pagamento_confirmado_em', g.pagamento_confirmado_em, 'nf_numero', g.nf_numero, 'vendedor_nome', g.vendedor_nome,
       'cancelado_em', p.cancelado_em, 'data_expectativa_cliente', p.data_expectativa_cliente,
       'instrucao_expedicao', p.instrucao_expedicao, 'observacao_pedido', p.observacao_pedido,
       'despachar_ate', g.despachar_ate, 'despacho_situacao', g.despacho_situacao),
    'cliente', CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'nome', c.razao_social, 'cpf', c.cpf,
       'telefone', c.telefone, 'email', c.email, 'cep', c.cep, 'logradouro', c.logradouro, 'numero', c.numero,
       'complemento', c.endereco_complemento, 'bairro', c.bairro, 'cidade', c.cidade, 'uf', c.uf) END,
    'permissoes', jsonb_build_object('eh_dono', v_dono, 'editar_itens', v_it,
       'trocar_meio', coalesce((v_perm->'campos'->'meio_pagamento'->>'pode')::boolean, false),
       'editar_cliente', v_cli,
       'cancelar', coalesce((v_perm->>'janela_aberta')::boolean, false) AND v_perm->>'situacao_pagamento' = 'aguardando',
       'motivo_bloqueio', v_perm->>'motivo_bloqueio',
       'campos', v_perm));
END $function$;