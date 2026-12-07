SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.vd_editar_pedido(p_pedido_id uuid, p_itens jsonb, p_entrega jsonb, p_observacao text, p_motivo text, p_meio text DEFAULT NULL::text, p_data_expectativa_cliente date DEFAULT NULL::date, p_alterar_expectativa boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: janela por fatos (fn_vd_permissoes_edicao), nao mais so aguardando_pagamento.
--   Pago/sem cobranca: pagamento intocado; pago que muda o total e recusado (D1, etapa 2). Ja no Bling sem NF: cancela e redesce.
-- 13/11/2026 PIX-SAFRA-LINK: meio pix_safra (forma pix, link Safrapay).
-- 25/10/2026 CARTAO-MAQUININHA: meio cartao_maquininha; cartao<->maquininha com total igual nao remonta (mesmo portao).
-- PEDIDOS SITE SP · EDITAR ANTES DO PAGAMENTO (03/10/2026, decisoes Flavio: cliente fixo; mesma tela do Novo pedido).
-- Mesmo calculo da criacao (fn_vd_calcular). Total mudou -> portao remontado (vd_remontar_pagamento): link/QR novos,
-- link antigo cancelado no Safra pelo safrapay-link/sync. Total igual -> pagamento intocado.
DECLARE v_meio_atual text; v_meio text := lower(nullif(btrim(coalesce(p_meio,'')),'')); v_troca_meio boolean := false; v_uid uuid := auth.uid(); v record; v_cli jsonb; v_calc jsonb; v_total numeric; v_mudou boolean; v_rem jsonb;
  v_prov uuid; v_pix jsonb; v_link text; v_itens_antes jsonb; v_so_cartao boolean := false; v_credito numeric := public.fn_vd_credito_aplicado(p_pedido_id); v_instrucao text; v_observacao text;
  v_perm jsonb; v_sit text; v_fila_ant jsonb; v_nova uuid; v_centro uuid; v_loja bigint;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_novo', v_uid) OR public.tem_permissao('tela.venda_direta_gestao', v_uid)) THEN
    RAISE EXCEPTION 'Sem permissao para editar pedido do Site SP.' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da alteracao.' USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.id_externo, p.estagio, p.origem, p.cancelado_em, p.parceiro_id, p.forma_solicitada, p.valor_liquido,
         p.valor_bruto, p.valor_frete, p.endereco_entrega, p.observacao_pedido, p.itens_json, p.vendedor_id, p.instrucao_expedicao
    INTO v FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Editar aqui so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo; END IF;
  v_perm := public.fn_vd_permissoes_edicao(v.id);
  v_sit := v_perm->>'situacao_pagamento';
  IF NOT coalesce((v_perm->>'janela_aberta')::boolean, false) THEN
    RAISE EXCEPTION 'Pedido %: %', v.id_externo, v_perm->>'motivo_bloqueio' USING ERRCODE = '22023'; END IF;
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'itens');
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'entrega');

  -- MEIO-NA-MESMA-GRAVACAO (03/10/2026): a edicao grava itens, entrega, beneficio e meio de uma vez —
  -- o pagamento e refeito uma unica vez, ja no valor novo (o atalho "Trocar meio" dentro da edicao salvava a parte).
  v_meio_atual := public.fn_vd_meio_atual(v.id);
  IF v_meio IS NOT NULL AND v_meio NOT IN ('pix','pix_safra','cartao','cartao_maquininha') THEN RAISE EXCEPTION 'Meio deve ser pix, pix_safra, cartao ou cartao_maquininha.' USING ERRCODE = '22023'; END IF;
  IF v_meio IS NOT NULL AND v_meio <> v_meio_atual THEN
    PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'meio_pagamento');
    PERFORM public.alterar_pagamento_pedido(v.id, CASE v_meio WHEN 'pix' THEN 'pix_antecipado' WHEN 'pix_safra' THEN 'pix_safra' WHEN 'cartao_maquininha' THEN 'cartao_maquininha' ELSE 'cartao_a_vista' END,
                                           'Pedidos Site SP — edicao: ' || btrim(p_motivo));
    UPDATE analises_credito SET formas_aceitas = ARRAY[CASE WHEN v_meio IN ('pix','pix_safra') THEN 'pix' ELSE 'cartao' END] WHERE pedido_id = v.id;
    -- cartao-link <-> maquininha: mesma forma; so remonta se o portao nao sobreviveu a troca.
    v_so_cartao := v_meio IN ('cartao','cartao_maquininha') AND v_meio_atual IN ('cartao','cartao_maquininha')
      AND EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND eh_portao AND pago_em IS NULL AND coalesce(status,'') <> 'cancelada');
    IF v_meio IN ('cartao_maquininha','pix') THEN
      UPDATE pagamento_link SET erro = 'Meio trocado para ' || v_meio || ' — link será cancelado no Safra' WHERE pedido_id = v.id AND status IN ('criando','aberto');
    END IF;
    UPDATE pedidos SET estagio = 'aguardando_pagamento' WHERE id = v.id AND estagio = 'cobranca';
    v_troca_meio := true;
    SELECT p.forma_solicitada INTO v.forma_solicitada FROM pedidos p WHERE p.id = v.id;
  END IF;
  SELECT jsonb_build_object('cep', cep, 'logradouro', logradouro, 'numero', numero, 'complemento', endereco_complemento,
                            'bairro', bairro, 'cidade', cidade, 'uf', uf) INTO v_cli FROM parceiros_comerciais WHERE id = v.parceiro_id;
  v_calc := public.fn_vd_calcular(coalesce(v_cli, '{}'::jsonb), p_itens, p_entrega);
  v_total := (v_calc->>'valor_total')::numeric;
  v_mudou := round(v_total, 2) <> round(v.valor_liquido, 2) OR (v_troca_meio AND NOT v_so_cartao);
  v_itens_antes := v.itens_json;
  IF v_sit <> 'aguardando' THEN
    IF v_sit = 'pago' AND round(v_total, 2) <> round(v.valor_liquido, 2) THEN
      RAISE EXCEPTION 'Pedido pago: mudança de valor fica para a etapa 2 (diferença de pagamento). Ajuste sem mudar o total ou cancele o pedido.' USING ERRCODE = '22023'; END IF;
    v_mudou := false; -- pagamento intocado (provisao/link nao mudam)
    -- Ja desceu ao Bling (sem NF): cancela la e redesce com os itens novos (mesmo mecanismo do vd_trocar_cd).
    IF EXISTS (SELECT 1 FROM bling_pedido_fila_b2c WHERE pedido_id = v.id AND status <> 'aguardando_destino') THEN
      v_fila_ant := public.fn_vd_cancelar_descida_bling(v.id, 'Pedido alterado: ' || btrim(p_motivo));
      SELECT p.origem_centro_id INTO v_centro FROM pedidos p WHERE p.id = v.id;
      SELECT loja_bling_id INTO v_loja FROM centro_distribuicao WHERE id = v_centro;
      INSERT INTO bling_pedido_fila_b2c (pedido_id, order_name, status, tentativas, divergencia_tag,
                                         loja_bling_id_resolvida, centro_id_resolvido, cd_escolhido_em)
      VALUES (v.id, v.id_externo, 'pendente', 0, false, v_loja, v_centro, now())
      RETURNING id INTO v_nova;
    END IF;
  END IF;

  SELECT s.instrucao, s.observacao INTO v_instrucao, v_observacao
    FROM public.fn_vd_separar_instrucao(p_observacao) s;
  UPDATE pedidos SET valor_bruto = (v_calc->>'valor_itens')::numeric, valor_frete = (v_calc->>'frete_cobrado')::numeric,
         valor_liquido = v_total, frete_tipo = v_calc->>'frete_tipo', estimativa_frete_valor = nullif((v_calc->>'custo_frete')::numeric, 0),
         endereco_entrega = v_calc->'endereco_entrega', itens_json = v_calc->'itens_json', desconto_pct = (v_calc->>'desconto_pct')::numeric,
         observacao_pedido = nullif(concat_ws(' · ', nullif(v_observacao,''), v_calc->>'obs_beneficio'), ''),
         instrucao_expedicao = v_instrucao,
         instrucao_expedicao_lida_em = CASE WHEN v.instrucao_expedicao IS DISTINCT FROM v_instrucao THEN NULL ELSE instrucao_expedicao_lida_em END,
         instrucao_expedicao_lida_por = CASE WHEN v.instrucao_expedicao IS DISTINCT FROM v_instrucao THEN NULL ELSE instrucao_expedicao_lida_por END
   WHERE id = v.id;
  IF v.instrucao_expedicao IS DISTINCT FROM v_instrucao THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
    VALUES (v.id, 'instrucao_expedicao_definida',
      CASE WHEN v_instrucao IS NULL THEN 'Instrução para expedição removida.' ELSE 'Instrução para expedição: ' || v_instrucao END,
      jsonb_build_object('antes', v.instrucao_expedicao, 'depois', v_instrucao, 'vendedor_id', v.vendedor_id), false,
      v_uid, 'humano', 'pedido');
  END IF;
  IF coalesce(p_alterar_expectativa, false) THEN
    PERFORM public.fn_vd_aplicar_expectativa_cliente(v.id, p_data_expectativa_cliente, false, v_uid, 'edicao');
  END IF;

  IF v_mudou THEN
    -- plano nao pago morre (mesma mecanica de alterar_pagamento_pedido) e o portao e remontado no valor novo
    -- CREDITO-NA-EDICAO (29/10/2026): so o portao morre; a provisao 'haver' (credito aplicado) fica.
    IF round(v_total, 2) < round(v_credito, 2) THEN
      RAISE EXCEPTION 'O novo total (R$ %) ficou menor que o crédito já aplicado (R$ %). Cancele o pedido e refaça.',
        to_char(round(v_total,2), 'FM999G999G990D00'), to_char(round(v_credito,2), 'FM999G999G990D00') USING ERRCODE = '22023';
    END IF;
    DELETE FROM provisao_recebimento WHERE pedido_id = v.id AND eh_portao AND status = 'prevista' AND pago_em IS NULL;
    UPDATE pedido_portao SET status = 'cancelado', updated_at = now() WHERE pedido_id = v.id AND status = 'provisorio';
    v_rem := public.vd_remontar_pagamento(v.id);
  END IF;

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (v.id, 'alterado', CASE WHEN v_sit = 'aguardando' THEN 'Pedido alterado antes do pagamento: ' ELSE 'Pedido alterado antes da separação: ' END || btrim(p_motivo) ||
          CASE WHEN v_fila_ant->>'bling_pedido_id' IS NOT NULL THEN ' · pedido Bling nº ' || coalesce(v_fila_ant->>'bling_pedido_numero', v_fila_ant->>'bling_pedido_id') || ' cancelado e redescido' ELSE '' END ||
          CASE WHEN v_mudou THEN ' · total R$ ' || v.valor_liquido || ' → R$ ' || v_total || ' (pagamento refeito — reenviar ao cliente)' ELSE ' · total inalterado' END,
          jsonb_build_object('motivo', btrim(p_motivo), 'por', v_uid, 'situacao_pagamento', v_sit, 'bling_antes', v_fila_ant, 'fila_nova', v_nova,
            'antes', jsonb_build_object('itens', v_itens_antes, 'valor_itens', v.valor_bruto, 'frete', v.valor_frete, 'total', v.valor_liquido, 'entrega', v.endereco_entrega),
            'depois', jsonb_build_object('itens', v_calc->'itens_json', 'valor_itens', v_calc->'valor_itens', 'frete', v_calc->'frete_cobrado', 'total', v_total, 'entrega', v_calc->'endereco_entrega')), false);

  RETURN jsonb_build_object('ok', true, 'pedido_id', v.id, 'id_externo', v.id_externo, 'valor_itens', (v_calc->>'valor_itens')::numeric,
    'frete_cobrado', (v_calc->>'frete_cobrado')::numeric, 'frete', v_calc->'endereco_entrega'->'frete', 'valor_total', v_total,
    'desconto_pedido', (v_calc->>'desconto_pedido')::numeric, 'desconto', v_calc->'endereco_entrega'->'desconto',
    'pagamento', public.fn_vd_meio_atual(v.id), 'meio_trocado', v_troca_meio,
    'pagamento_refeito', v_mudou, 'valor_anterior', v.valor_liquido,
    'provisao_id', v_rem->'provisao_id', 'link_pagamento', v_rem->>'link_pagamento', 'pix_copia_cola', v_rem->>'pix_copia_cola',
    'avisos', v_calc->'avisos', 'credito_aplicado', v_credito, 'valor_a_pagar', round(v_total - v_credito, 2), 'estagio', (SELECT estagio FROM pedidos WHERE id = v.id),
    'situacao_pagamento', v_sit, 'redesceu_bling', v_nova IS NOT NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_balcao_vd_editar(p_fop_profile_id uuid, p_pedido_id uuid, p_itens jsonb, p_entrega jsonb, p_observacao text, p_motivo text, p_meio text DEFAULT NULL::text, p_data_expectativa_cliente date DEFAULT NULL::date, p_alterar_expectativa boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: janela unica (fn_vd_permissoes_edicao).
-- B2C-EDICAO-COMERCIAL (29/11/2026): qualquer vendedor ativo do comercial, nao so o dono.
-- BALCAO EDICAO (27/10/2026): wrapper do vd_editar_pedido (porta oficial) para o vendedor dono no FOP.
DECLARE v_vend uuid; v_t0 timestamptz := now(); v_res jsonb; v_perm jsonb;
BEGIN
  v_vend := public.fn_balcao_validar_vendedor(p_fop_profile_id, p_pedido_id);
  v_perm := public.fn_vd_permissoes_edicao(p_pedido_id);
  IF NOT coalesce((v_perm->>'janela_aberta')::boolean, false) THEN
    RAISE EXCEPTION 'Pedido %: %', v_perm->>'id_externo', v_perm->>'motivo_bloqueio' USING ERRCODE = '22023'; END IF;
  v_res := public.vd_editar_pedido(p_pedido_id, p_itens, p_entrega, p_observacao, p_motivo, p_meio, p_data_expectativa_cliente, p_alterar_expectativa);
  PERFORM public.fn_balcao_carimbar_evento(p_pedido_id, p_fop_profile_id, v_vend, v_t0);
  RETURN v_res;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_balcao_vd_trocar_meio(p_fop_profile_id uuid, p_pedido_id uuid, p_meio text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: janela unica (fn_vd_permissoes_edicao).
-- B2C-EDICAO-COMERCIAL (29/11/2026): qualquer vendedor ativo do comercial, nao so o dono.
-- BALCAO EDICAO (27/10/2026): wrapper do vd_trocar_meio_pagamento (porta oficial) para o vendedor dono no FOP.
DECLARE v_vend uuid; v_t0 timestamptz := now(); v_res jsonb; v_perm jsonb;
BEGIN
  v_vend := public.fn_balcao_validar_vendedor(p_fop_profile_id, p_pedido_id);
  v_perm := public.fn_vd_permissoes_edicao(p_pedido_id);
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'meio_pagamento');
  v_res := public.vd_trocar_meio_pagamento(p_pedido_id, p_meio, p_motivo);
  PERFORM public.fn_balcao_carimbar_evento(p_pedido_id, p_fop_profile_id, v_vend, v_t0);
  RETURN v_res;
END $function$;