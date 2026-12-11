SET LOCAL lock_timeout = '3s';

-- INSTRUCAO-EXPEDICAO-TODOS-CANAIS (11/12/2026): janela única da instrução por canal.
CREATE OR REPLACE FUNCTION public.fn_pedido_instrucao_janela(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v record; v_motivo text;
BEGIN
  SELECT id, origem, cancelado_em, despachado_em, xpm_expedicao_codigo, xpm_enviado_em INTO v FROM pedidos WHERE id = p_pedido_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido % não existe.', p_pedido_id USING ERRCODE = 'P0002'; END IF;
  IF v.origem = 'venda_direta' THEN
    BEGIN
      PERFORM public.fn_vd_exigir_campo_editavel(public.fn_vd_janela_decidir(public.fn_vd_janela_fatos(p_pedido_id, 'sncf')), 'instrucao_expedicao');
    EXCEPTION WHEN OTHERS THEN v_motivo := SQLERRM;
    END;
  ELSIF v.cancelado_em IS NOT NULL THEN v_motivo := 'Pedido cancelado: a instrução para expedição não pode mais mudar.';
  ELSIF v.despachado_em IS NOT NULL OR public.fn_pedido_despacho_valido(v.id) THEN v_motivo := 'Pedido já despachado: a instrução para expedição não pode mais mudar.';
  ELSIF EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v.id AND tipo_evento = 'mesa_separacao_iniciada') THEN
    v_motivo := 'A separação já começou: a instrução para expedição não pode mais mudar.';
  END IF;
  RETURN jsonb_build_object('editavel', v_motivo IS NULL, 'motivo', v_motivo,
    'xpm_aceito', v.xpm_expedicao_codigo IS NOT NULL OR v.xpm_enviado_em IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.fn_pedido_instrucao_janela(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_instrucao_janela(uuid) TO authenticated, service_role;

-- Porta única de escrita (interna): janela + gravação + evento; nunca reenvia à XPM.
CREATE OR REPLACE FUNCTION public._fn_pedido_instrucao_gravar(p_pedido_id uuid, p_texto text, p_ator_tipo text, p_ator_origem text, p_operador uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_antes text; v_novo text := nullif(trim(p_texto), ''); v_j jsonb; v_xpm boolean;
BEGIN
  SELECT instrucao_expedicao INTO v_antes FROM pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido % não existe.', p_pedido_id; END IF;
  IF v_antes IS NOT DISTINCT FROM v_novo THEN RETURN jsonb_build_object('ok', true, 'mudou', false); END IF;
  v_j := public.fn_pedido_instrucao_janela(p_pedido_id);
  IF NOT (v_j->>'editavel')::boolean THEN RAISE EXCEPTION '%', v_j->>'motivo' USING ERRCODE = '22023'; END IF;
  v_xpm := (v_j->>'xpm_aceito')::boolean;
  UPDATE pedidos SET instrucao_expedicao = v_novo WHERE id = p_pedido_id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'instrucao_expedicao_definida',
          (CASE WHEN v_novo IS NULL THEN 'Instrução para expedição removida.' ELSE 'Instrução para expedição: ' || v_novo END)
            || CASE WHEN v_xpm THEN ' · Pedido já está na XPM: avisar a XPM (não reenviado).' ELSE '' END,
          jsonb_build_object('antes', v_antes, 'depois', v_novo, 'xpm_ja_aceito', v_xpm, 'origem', p_ator_origem),
          p_ator_tipo <> 'humano', p_operador, p_ator_tipo, p_ator_origem);
  RETURN jsonb_build_object('ok', true, 'mudou', true, 'xpm_ja_aceito', v_xpm);
END $$;
REVOKE ALL ON FUNCTION public._fn_pedido_instrucao_gravar(uuid, text, text, text, uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_pedido_definir_instrucao_expedicao(p_pedido_id uuid, p_texto text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
-- 11/12/2026 INSTRUCAO-EXPEDICAO-TODOS-CANAIS: todos os canais pela mesma porta (_fn_pedido_instrucao_gravar).
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem usuário autenticado.'; END IF;
  RETURN public._fn_pedido_instrucao_gravar(p_pedido_id, p_texto, 'humano', 'pedido', auth.uid());
END $$;

-- Ponte FOP: p_instrucao_expedicao no fim de receber_pedido_externo (DROP + CREATE para não criar sobrecarga ambígua).
DO $do$
DECLARE d text; n text;
  v_sig_ant constant text := 'p_observacao_cliente text DEFAULT NULL::text)';
  v_ja constant text := E'    RETURN json_build_object(\n      ''pedido_id'',      v_pedido_existente_id,';
  v_novo constant text := ') RETURNING id INTO v_pedido_id;';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'receber_pedido_externo' AND p.pronamespace = 'public'::regnamespace;
  IF position(v_sig_ant in d) = 0 OR position(v_ja in d) = 0 OR position(v_novo in d) = 0 THEN
    RAISE EXCEPTION 'receber_pedido_externo: trecho esperado não encontrado';
  END IF;
  n := replace(d, v_sig_ant, 'p_observacao_cliente text DEFAULT NULL::text, p_instrucao_expedicao text DEFAULT NULL::text)');
  n := replace(n, v_ja, E'    -- INSTRUCAO-EXPEDICAO-TODOS-CANAIS: reenvio só troca a instrução se veio preenchida e mudou.\n'
    || E'    IF nullif(btrim(coalesce(p_instrucao_expedicao, '''')), '''') IS NOT NULL THEN\n'
    || E'      BEGIN\n        PERFORM public._fn_pedido_instrucao_gravar(v_pedido_existente_id, p_instrucao_expedicao, ''sistema'', ''fop'', NULL);\n'
    || E'      EXCEPTION WHEN OTHERS THEN\n'
    || E'        INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)\n'
    || E'        VALUES (v_pedido_existente_id, ''alterado'', ''Instrução para expedição do FOP não aplicada: '' || SQLERRM,\n'
    || E'          jsonb_build_object(''acao'', ''instrucao_fop_recusada'', ''texto'', p_instrucao_expedicao, ''erro'', SQLERRM), true, ''sistema'', ''fop'');\n'
    || E'      END;\n    END IF;\n\n' || v_ja);
  n := replace(n, v_novo, v_novo || E'\n\n  IF nullif(btrim(coalesce(p_instrucao_expedicao, '''')), '''') IS NOT NULL THEN\n'
    || E'    PERFORM public._fn_pedido_instrucao_gravar(v_pedido_id, p_instrucao_expedicao, ''sistema'', ''fop'', NULL);\n  END IF;');
  DROP FUNCTION public.receber_pedido_externo(text,text,date,numeric,numeric,text,text,numeric,text,text,jsonb,text,text,text,text,boolean,text,text,text,text,text,text,text,text,text,text,jsonb,jsonb,text,text,text,text[],text,jsonb,text,text);
  EXECUTE n;
END $do$;
REVOKE ALL ON FUNCTION public.receber_pedido_externo(text,text,date,numeric,numeric,text,text,numeric,text,text,jsonb,text,text,text,text,boolean,text,text,text,text,text,text,text,text,text,text,jsonb,jsonb,text,text,text,text[],text,jsonb,text,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.receber_pedido_externo(text,text,date,numeric,numeric,text,text,numeric,text,text,jsonb,text,text,text,text,boolean,text,text,text,text,text,text,text,text,text,text,jsonb,jsonb,text,text,text,text[],text,jsonb,text,text,text) TO authenticated, service_role;

-- XPM: a instrução vai em obsExpedicao (o separador vê no WNS), prefixada "EXPEDIÇÃO: ".
DO $do$
DECLARE d text; n text;
  a1 constant text := 'p.itens_json, p.cancelado_em, p.xpm_expedicao_codigo, p.frete_tipo,';
  a2 constant text := $q$'obsExpedicao', 'Pedido ' || v_r.id_externo || ' via SNCF' || coalesce(' · ' || v_obs_compl, ''),$q$;
BEGIN
  d := pg_get_functiondef('public.fn_xpm_payload_expedicao(uuid,text[])'::regprocedure);
  IF position(a1 in d) = 0 OR position(a2 in d) = 0 THEN RAISE EXCEPTION 'fn_xpm_payload_expedicao: trecho esperado não encontrado'; END IF;
  n := replace(d, a1, 'p.itens_json, p.cancelado_em, p.xpm_expedicao_codigo, p.frete_tipo, p.instrucao_expedicao,');
  n := replace(n, a2, $q$'obsExpedicao', 'Pedido ' || v_r.id_externo || ' via SNCF' || coalesce(' · ' || v_obs_compl, '') || coalesce(' · EXPEDIÇÃO: ' || nullif(btrim(v_r.instrucao_expedicao), ''), ''),$q$);
  EXECUTE n;
END $do$;