SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.vd_trocar_meio_pagamento(p_pedido_id uuid, p_meio text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- 13/11/2026 PIX-SAFRA-LINK: aceita pix_safra (forma pix, link Safrapay); precisa_novo_link_pix no retorno.
-- 25/10/2026 CARTAO-MAQUININHA: aceita cartao_maquininha; compara pelo codigo da regra; cartao<->maquininha nao remonta (mesmo portao).
-- PEDIDOS SITE SP · TROCAR MEIO (03/10/2026, decisao Flavio: vendedor troca livremente entre PIX e cartao a vista).
-- Encadeia as portas oficiais: alterar_pagamento_pedido (forma/condicao/regra, invalida o plano)
-- -> vd_remontar_pagamento (novo portao no meio novo). Ajusta formas_aceitas da analise automatica.
-- O link antigo (se houver) e cancelado no Safra pelo safrapay-link / safrapay-link-sync.
DECLARE v_uid uuid := auth.uid(); v record; v_meio text := lower(btrim(coalesce(p_meio,''))); v_slug text; v_alt jsonb; v_rem jsonb; v_atual text; v_portao uuid; v_perm jsonb;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT public.tem_permissao('tela.venda_direta_gestao', v_uid) THEN
    RAISE EXCEPTION 'Sem permissao para trocar o meio de pagamento.' USING ERRCODE = '42501';
  END IF;
  IF v_meio NOT IN ('pix','pix_safra','cartao','cartao_maquininha') THEN RAISE EXCEPTION 'Meio deve ser pix, pix_safra, cartao ou cartao_maquininha.' USING ERRCODE = '22023'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da troca.' USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.id_externo, p.estagio, p.origem, p.cancelado_em, p.forma_solicitada INTO v FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Trocar meio aqui so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo; END IF;
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: mesma janela da edicao.
  v_perm := public.fn_vd_permissoes_edicao(v.id);
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'meio_pagamento');
  IF EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL) THEN
    RAISE EXCEPTION 'Pedido % ja tem pagamento registrado — trocar o meio exige estorno.', v.id_externo;
  END IF;
  v_atual := public.fn_vd_meio_atual(v.id);
  IF v_atual = v_meio THEN
    RAISE EXCEPTION 'Pedido % ja e %.', v.id_externo, v_meio USING ERRCODE = '22023';
  END IF;
  v_slug := CASE v_meio WHEN 'pix' THEN 'pix_antecipado' WHEN 'pix_safra' THEN 'pix_safra' WHEN 'cartao_maquininha' THEN 'cartao_maquininha' ELSE 'cartao_a_vista' END;
  v_alt := public.alterar_pagamento_pedido(v.id, v_slug, 'Pedidos Site SP — troca de meio: ' || btrim(p_motivo));
  UPDATE analises_credito SET formas_aceitas = ARRAY[CASE WHEN v_meio IN ('pix','pix_safra') THEN 'pix' ELSE 'cartao' END] WHERE pedido_id = v.id;
  IF v_meio IN ('cartao_maquininha','pix') THEN
    UPDATE pagamento_link SET erro = 'Meio trocado para ' || v_meio || ' — link será cancelado no Safra' WHERE pedido_id = v.id AND status IN ('criando','aberto');
  END IF;
  SELECT pr.id INTO v_portao FROM provisao_recebimento pr
   WHERE pr.pedido_id = v.id AND pr.eh_portao AND pr.pago_em IS NULL AND coalesce(pr.status,'') <> 'cancelada'
   ORDER BY pr.created_at DESC LIMIT 1;
  IF v_meio IN ('cartao','cartao_maquininha') AND v_atual IN ('cartao','cartao_maquininha') AND v_portao IS NOT NULL THEN
    -- cartao-link <-> maquininha: mesma forma, portao identico; nao remonta.
    SELECT jsonb_build_object('ok', true, 'id_externo', v.id_externo, 'valor', p.valor_liquido, 'forma', 'cartao', 'provisao_id', v_portao,
      'link_pagamento', NULL, 'pix_copia_cola', NULL, 'precisa_novo_link_cartao', v_meio = 'cartao', 'precisa_novo_link_pix', false)
      INTO v_rem FROM pedidos p WHERE p.id = v.id;
  ELSE
    v_rem := public.vd_remontar_pagamento(v.id);
  END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (v.id, 'alterado', 'Meio de pagamento trocado de ' || coalesce(v_atual,'—') || ' para ' || v_meio || ': ' || btrim(p_motivo),
          jsonb_build_object('de', v_atual, 'para', v_meio, 'motivo', btrim(p_motivo), 'por', v_uid), false);
  RETURN v_rem || jsonb_build_object('meio_anterior', v_atual, 'meio', v_meio);
END $function$;

CREATE OR REPLACE FUNCTION public.vd_trocar_cd(p_pedido_id uuid, p_centro_codigo text, p_motivo text, p_transportadora_id uuid DEFAULT NULL::uuid, p_frete_tipo text DEFAULT NULL::text, p_frete_estimado numeric DEFAULT NULL::numeric, p_servico text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: janela pela fn_vd_permissoes_edicao (campo cd); Bling pelo fn_vd_cancelar_descida_bling.
-- VD-SAI-DE-SC (17/11/2026, decisao Flavio, caso VD-0094): troca o CD de expedicao de uma Venda Direta ANTES da NF.
-- Pedido ja no Bling: cancela la pela fila de situacao (fn_bling_situacao_enfileirar).
-- CD armazem (XPM): segue a REGUA DO B2B — vai a XPM sem NF (xpm_pedido_fila_b2c, nf_id nulo); no Conferido
--   vira pre_faturamento, fn_trg_vd_enfileira_descida desce ao Bling com volumes/peso reais e a NF sai depois.
--   Exige pedido pago (pre_faturamento).
-- Outro CD: reenfileira a descida ao Bling na loja do CD novo (NF antes, como hoje).
-- Retirada/balcao saindo de outro CD exige transportadora: entrega no endereco do cadastro do cliente.
-- v1: o total nao muda (frete absorvido pela Fetely). Frete repassado = pedido novo.
DECLARE v_uid uuid := auth.uid(); v record; v_de record; v_para record; v_fila record; v_cli record;
  v_modal text; v_end jsonb; v_ft text; v_prep jsonb; v_est jsonb; v_peso numeric; v_sem jsonb;
  v_cancel uuid; v_nova uuid; v_perm jsonb; v_xpm boolean; v_fila_xpm uuid;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT public.tem_permissao('tela.venda_direta_gestao', v_uid) THEN
    RAISE EXCEPTION 'Sem permissao para trocar o CD de pedido do Site SP.' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da troca de CD.' USING ERRCODE = '22023'; END IF;

  SELECT p.* INTO v FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Trocar CD aqui so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo; END IF;
  IF v.estagio NOT IN ('aguardando_pagamento','cobranca','pre_faturamento') THEN
    RAISE EXCEPTION 'Pedido % em % — a troca de CD vale so antes da NF e da separacao.', v.id_externo, v.estagio USING ERRCODE = '22023'; END IF;
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: NF/XPM/separacao/reembolso pela janela unica.
  v_perm := public.fn_vd_permissoes_edicao(v.id);
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'cd');

  SELECT c.id, c.codigo, c.rotulo_curto INTO v_de FROM centro_distribuicao c WHERE c.id = v.origem_centro_id;
  SELECT c.id, c.codigo, c.loja_bling_id, c.rotulo_curto, (c.tipo = 'armazem' AND c.poder_de_terceiro) AS armazem_terceiro INTO v_para
    FROM centro_distribuicao c
   WHERE c.codigo = p_centro_codigo AND c.ativo AND c.vende
     AND EXISTS (SELECT 1 FROM centro_canal cc WHERE cc.centro_codigo = c.codigo AND cc.canal = 'B2C' AND cc.habilitado);
  IF v_para.id IS NULL THEN RAISE EXCEPTION 'CD % nao vende B2C.', p_centro_codigo USING ERRCODE = '22023'; END IF;
  IF v_para.loja_bling_id IS NULL THEN RAISE EXCEPTION 'CD % sem loja do Bling.', p_centro_codigo; END IF;
  IF v_de.id = v_para.id THEN RAISE EXCEPTION 'Pedido % ja sai de %.', v.id_externo, v_para.rotulo_curto USING ERRCODE = '22023'; END IF;
  v_xpm := coalesce(v_para.armazem_terceiro, false);
  IF v_xpm AND v.estagio <> 'pre_faturamento' THEN
    RAISE EXCEPTION 'Pedido % ainda nao foi pago — para sair de % troque o CD depois do pagamento.', v.id_externo, v_para.rotulo_curto USING ERRCODE = '22023'; END IF;

  -- Entrega
  v_modal := coalesce(nullif(v.endereco_entrega->>'modal',''), 'entrega');
  v_end := coalesce(v.endereco_entrega, '{}'::jsonb);
  IF p_transportadora_id IS NOT NULL OR v_modal IN ('retirada','balcao') THEN
    IF p_transportadora_id IS NULL THEN
      RAISE EXCEPTION 'Pedido % e retirada: saindo de % precisa de transportadora.', v.id_externo, v_para.rotulo_curto USING ERRCODE = '22023'; END IF;
    -- VD-SAI-SC-CORREIOS (23/11/2026, opcao 1 Flavio): Correios vale pela agencia do CD de destino (transportadora_agencia_cd).
    IF NOT EXISTS (SELECT 1 FROM parceiros_comerciais t WHERE t.id = p_transportadora_id AND nullif(t.bling_id,'') IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM transportadora_agencia_cd m JOIN parceiros_comerciais a ON a.id = m.agencia_id
                        WHERE m.transportadora_id = p_transportadora_id AND m.centro_codigo = v_para.codigo AND m.ativo
                          AND nullif(a.bling_id,'') IS NOT NULL) THEN
      RAISE EXCEPTION 'Transportadora sem cadastro no Bling (bling_id).' USING ERRCODE = '22023'; END IF;
    IF v_modal IN ('retirada','balcao') THEN
      SELECT cep, logradouro, numero, endereco_complemento, bairro, cidade, uf INTO v_cli FROM parceiros_comerciais WHERE id = v.parceiro_id;
      IF nullif(btrim(coalesce(v_cli.cep,'')),'') IS NULL OR nullif(btrim(coalesce(v_cli.logradouro,'')),'') IS NULL
         OR nullif(btrim(coalesce(v_cli.cidade,'')),'') IS NULL OR nullif(btrim(coalesce(v_cli.uf,'')),'') IS NULL THEN
        RAISE EXCEPTION 'Cliente sem endereco completo no cadastro (CEP, logradouro, cidade e UF) — corrija o cadastro antes.' USING ERRCODE = '22023'; END IF;
      v_end := (v_end - 'local' - 'frete') || jsonb_build_object('cep', v_cli.cep, 'logradouro', v_cli.logradouro, 'numero', v_cli.numero,
        'complemento', v_cli.endereco_complemento, 'bairro', v_cli.bairro, 'cidade', v_cli.cidade, 'uf', v_cli.uf);
    END IF;
    v_end := v_end || jsonb_build_object('modal', 'transportadora', 'transportadora_id', p_transportadora_id);
    IF nullif(btrim(coalesce(p_servico,'')),'') IS NOT NULL THEN PERFORM public.fn_vd_correios_sc_servico(p_servico); v_end := v_end || jsonb_build_object('servico', upper(btrim(p_servico))); END IF;
    v_modal := 'transportadora';
  END IF;

  v_ft := coalesce(nullif(p_frete_tipo,''), CASE WHEN v_modal = 'transportadora' THEN 'CIF_ABSORVIDO' ELSE v.frete_tipo END);
  IF NOT EXISTS (SELECT 1 FROM frete_tipos WHERE codigo = v_ft AND ativo) THEN RAISE EXCEPTION 'Tipo de frete % invalido.', v_ft USING ERRCODE = '22023'; END IF;
  IF v_ft = 'CIF_REPASSADO' AND coalesce(v.valor_frete,0) = 0 THEN
    RAISE EXCEPTION 'Frete repassado muda o total — a troca de CD v1 so aceita frete absorvido.' USING ERRCODE = '22023'; END IF;

  IF v_modal = 'transportadora' THEN
    BEGIN
      v_prep := fn_frete_preparar_cotacao((SELECT jsonb_agg(jsonb_build_object('sku', sku, 'quantidade', quantidade)) FROM pedido_itens WHERE pedido_id = v.id));
      v_peso := greatest(ceil(coalesce((v_prep->>'peso_g')::numeric,0) / 1000.0), ceil(coalesce((v_prep->>'volume_l')::numeric,0) * 0.3));
      v_est := fn_frete_estimado(p_transportadora_id, v_end->>'cep', v_peso, current_date, v.valor_liquido);
    EXCEPTION WHEN OTHERS THEN v_est := jsonb_build_object('erro', SQLERRM); END;
  END IF;

  SELECT jsonb_agg(jsonb_build_object('sku', pi.sku, 'quantidade', pi.quantidade, 'saldo', coalesce(ec.disp,0))) INTO v_sem
    FROM pedido_itens pi
    LEFT JOIN LATERAL (SELECT sum(e.disponivel) disp FROM vw_estoque_centro e WHERE e.sku = pi.sku AND e.centro_id = v_para.id) ec ON true
   WHERE pi.pedido_id = v.id AND coalesce(ec.disp,0) < pi.quantidade;

  -- Bling: cancela o pedido antigo
  SELECT * INTO v_fila FROM jsonb_populate_record(NULL::bling_pedido_fila_b2c, public.fn_vd_cancelar_descida_bling(v.id,
    'Troca de CD ' || coalesce(v_de.codigo,'?') || ' -> ' || v_para.codigo || ': ' || btrim(p_motivo)));

  UPDATE pedidos SET origem_centro_id = v_para.id, endereco_entrega = v_end, frete_tipo = v_ft,
         transportadora_id = CASE WHEN v_modal = 'transportadora' THEN p_transportadora_id ELSE transportadora_id END,
         estimativa_frete_valor = coalesce(p_frete_estimado, nullif(v_est->>'valor_estimado','')::numeric, estimativa_frete_valor),
         bling_id_destino = NULL
   WHERE id = v.id;

  IF v_xpm THEN
    -- Regua B2B: vai a XPM antes da NF.
    UPDATE pedidos SET estagio = 'pre_separacao' WHERE id = v.id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (v.id, 'mudou_estagio', v.estagio, 'pre_separacao', 'Sai de ' || v_para.rotulo_curto || ': vai a XPM antes da NF (volumes reais na NF).',
            jsonb_build_object('para_centro', v_para.codigo, 'regua', 'B2B'), true, 'sistema', 'vd_trocar_cd');
    IF NOT EXISTS (SELECT 1 FROM xpm_pedido_fila_b2c WHERE pedido_id = v.id AND nf_id IS NULL AND status <> 'erro') THEN
      INSERT INTO xpm_pedido_fila_b2c (nf_id, shopify_id, pedido_id, status) VALUES (NULL, v.id_externo, v.id, 'pendente');
    END IF;
    SELECT id INTO v_fila_xpm FROM xpm_pedido_fila_b2c WHERE pedido_id = v.id AND nf_id IS NULL ORDER BY enfileirado_em DESC LIMIT 1;
  ELSIF v.estagio = 'pre_faturamento' THEN
    INSERT INTO bling_pedido_fila_b2c (pedido_id, order_name, status, tentativas, divergencia_tag,
                                       loja_bling_id_resolvida, centro_id_resolvido, cd_escolhido_em)
    VALUES (v.id, v.id_externo, 'pendente', 0, false, v_para.loja_bling_id, v_para.id, now())
    RETURNING id INTO v_nova;
  END IF;
  -- historico da troca sobrevive a linha da fila (FK ON DELETE SET NULL, 17/11/2026)
  INSERT INTO b2c_troca_cd (fila_id, order_name, de_centro, para_centro, motivo, trocado_por)
  VALUES (v_nova, v.id_externo, v_de.codigo, v_para.codigo, btrim(p_motivo), v_uid);

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (v.id, 'alterado',
    'CD trocado: ' || coalesce(v_de.rotulo_curto,'?') || ' → ' || v_para.rotulo_curto || ' · ' || btrim(p_motivo) ||
    CASE WHEN v_fila.bling_pedido_id IS NOT NULL THEN ' · pedido Bling nº ' || coalesce(v_fila.bling_pedido_numero, v_fila.bling_pedido_id::text) || ' cancelado' ELSE '' END ||
    CASE WHEN v_xpm THEN ' · vai a XPM antes da NF' WHEN v_nova IS NOT NULL THEN ' · desce de novo na loja ' || v_para.rotulo_curto ELSE '' END ||
    CASE WHEN v_modal = 'transportadora' THEN ' · entrega por transportadora, frete ' || v_ft ELSE '' END,
    jsonb_build_object('motivo', btrim(p_motivo), 'por', v_uid, 'de_centro', v_de.codigo, 'para_centro', v_para.codigo, 'regua', CASE WHEN v_xpm THEN 'B2B' ELSE 'B2C' END,
      'antes', jsonb_build_object('entrega', v.endereco_entrega, 'frete_tipo', v.frete_tipo, 'transportadora_id', v.transportadora_id, 'bling', to_jsonb(v_fila)),
      'depois', jsonb_build_object('entrega', v_end, 'frete_tipo', v_ft, 'transportadora_id', CASE WHEN v_modal='transportadora' THEN p_transportadora_id END),
      'frete_estimado', v_est, 'sem_saldo_destino', v_sem, 'bling_cancelamento_fila_id', v_cancel, 'xpm_fila_id', v_fila_xpm), false);

  RETURN jsonb_build_object('ok', true, 'id_externo', v.id_externo, 'de', v_de.codigo, 'para', v_para.codigo,
    'modal', v_modal, 'frete_tipo', v_ft, 'frete_estimado', coalesce(to_jsonb(p_frete_estimado), v_est->'valor_estimado'), 'servico', p_servico, 'prazo_dias', v_est->'prazo_dias',
    'bling_cancelado', v_fila.bling_pedido_numero, 'reenfileirado', v_nova IS NOT NULL, 'vai_para_xpm', v_xpm,
    'sem_saldo_destino', coalesce(v_sem, '[]'::jsonb));
END $function$;