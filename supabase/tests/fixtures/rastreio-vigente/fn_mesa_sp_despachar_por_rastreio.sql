CREATE OR REPLACE FUNCTION public.fn_mesa_sp_despachar_por_rastreio(p_codigo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; v_ped record; v_mov jsonb; v_emb timestamptz; v_modal text; v_em timestamptz; v_desc text; v_nome text;
BEGIN
  SELECT * INTO r FROM pedido_rastreamento WHERE codigo_rastreio = p_codigo;
  IF r.pedido_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'sem_pedido'); END IF;
  v_mov := public.fn_correios_primeiro_movimento(r.eventos);
  IF v_mov IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'sem_movimento'); END IF;

  SELECT max(criado_em) INTO v_emb FROM pedido_eventos WHERE pedido_id = r.pedido_id AND tipo_evento = 'mesa_embalado';
  IF v_emb IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'fora_da_mesa'); END IF;
  -- Postagem na agência segue a regra MESA-SP-AGENCIA-BIPE-VENCE (bipe obrigatório).
  IF EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = r.pedido_id AND tipo_evento = 'mesa_postagem_agencia') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'postagem_agencia'); END IF;
  IF EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = r.pedido_id AND tipo_evento = 'mesa_despachado'
              AND (criado_em > v_emb OR metadata->>'referencia' = p_codigo)) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'ja_despachado'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = r.pedido_id AND tipo_evento = 'mesa_documentos_ok' AND criado_em > v_emb) THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'documentos_pendentes'); END IF;

  v_modal := public.fn_mesa_sp_modal_do_pedido(r.pedido_id);
  SELECT nome INTO v_nome FROM b2c_modal_entrega WHERE codigo = v_modal AND exige_etiqueta_correios;
  IF v_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', 'modal_nao_correios'); END IF;

  SELECT id, estagio, canal INTO v_ped FROM pedidos WHERE id = r.pedido_id FOR UPDATE;
  IF v_ped.estagio IN ('cancelado','entregue') THEN RETURN jsonb_build_object('ok', false, 'motivo', 'estagio_' || v_ped.estagio); END IF;
  v_em := (v_mov->>'em')::timestamptz;
  v_desc := format('Mesa SP: despachado via %s — ref %s (Correios: %s)', v_nome, p_codigo, v_mov->>'descricao');

  IF v_ped.canal = 'B2B' AND v_ped.estagio = 'faturado' THEN
    PERFORM public.transicionar_pedido(r.pedido_id, 'em_transporte', NULL, v_desc, true);
  ELSIF v_ped.estagio = 'em_separacao' THEN
    UPDATE pedidos SET estagio = 'em_transporte' WHERE id = r.pedido_id;
  END IF;

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem, criado_em)
  VALUES (r.pedido_id, 'mesa_despachado', v_ped.estagio, 'em_transporte', v_desc || '.',
          jsonb_build_object('modal', v_modal, 'referencia', p_codigo, 'codigo', p_codigo, 'executor', NULL,
                             'evento_correios', v_mov - 'em', 'evento_correios_em', v_em, 'origem', 'correios_rastreio'),
          true, 'sistema', 'correios_rastreio', v_em);
  RETURN jsonb_build_object('ok', true, 'pedido_id', r.pedido_id, 'codigo', p_codigo, 'despachado_em', v_em);
END $function$