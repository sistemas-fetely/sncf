SET LOCAL lock_timeout = '3s';

-- VD-OBS-E-EXPECTATIVA (05/12/2026): data que o vendedor informa como expectativa do cliente.
-- So informacao: NAO alimenta meta, previsao, vw_pedido_entrega nem calculo de prazo.
ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS data_expectativa_cliente date NULL;
COMMENT ON COLUMN public.pedidos.data_expectativa_cliente IS
  'Expectativa de recebimento informada pelo vendedor (VD-OBS-E-EXPECTATIVA). Somente informativa: nunca usar em meta, previsao ou prazo.';

DO $do$
DECLARE d text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO d FROM pg_constraint
   WHERE conname = 'pedido_eventos_tipo_evento_check' AND conrelid = 'public.pedido_eventos'::regclass;
  IF position('expectativa_cliente_definida' in d) = 0 THEN
    IF position('''executor_corrigido''::text]' in d) = 0 THEN
      RAISE EXCEPTION 'pedido_eventos_tipo_evento_check: trecho esperado nao encontrado';
    END IF;
    d := replace(d, '''executor_corrigido''::text]', '''executor_corrigido''::text, ''expectativa_cliente_definida''::text]');
    d := replace(d, ' NOT VALID', '');
    EXECUTE 'ALTER TABLE public.pedido_eventos DROP CONSTRAINT pedido_eventos_tipo_evento_check';
    EXECUTE 'ALTER TABLE public.pedido_eventos ADD CONSTRAINT pedido_eventos_tipo_evento_check ' || d || ' NOT VALID';
  END IF;
END $do$;

-- Porta unica de gravacao (interna): valida, grava e registra o evento.
CREATE OR REPLACE FUNCTION public.fn_vd_aplicar_expectativa_cliente(p_pedido_id uuid, p_data date, p_criacao boolean, p_operador uuid, p_origem text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_antes date; v_hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF p_criacao AND p_data IS NOT NULL AND p_data < v_hoje THEN
    RAISE EXCEPTION 'Data de expectativa do cliente (%) nao pode ser no passado.', to_char(p_data, 'DD/MM/YYYY') USING ERRCODE = '22023';
  END IF;
  SELECT data_expectativa_cliente INTO v_antes FROM pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido % nao existe.', p_pedido_id; END IF;
  IF v_antes IS NOT DISTINCT FROM p_data THEN RETURN jsonb_build_object('ok', true, 'mudou', false, 'data_expectativa_cliente', p_data); END IF;
  UPDATE pedidos SET data_expectativa_cliente = p_data WHERE id = p_pedido_id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'expectativa_cliente_definida',
    CASE WHEN p_data IS NULL THEN 'Expectativa do cliente removida.'
         ELSE 'Cliente espera receber em ' || to_char(p_data, 'DD/MM/YYYY') || '.' END,
    jsonb_build_object('antes', v_antes, 'depois', p_data, 'origem', p_origem), false, p_operador, 'humano', 'pedido');
  RETURN jsonb_build_object('ok', true, 'mudou', true, 'data_expectativa_cliente', p_data);
END $function$;
REVOKE ALL ON FUNCTION public.fn_vd_aplicar_expectativa_cliente(uuid, date, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_vd_aplicar_expectativa_cliente(uuid, date, boolean, uuid, text) TO service_role;

-- RPC da gaveta: definir/alterar/limpar em pedido ja criado.
CREATE OR REPLACE FUNCTION public.fn_vd_definir_expectativa_cliente(p_pedido_id uuid, p_data date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_uid uuid := auth.uid(); v record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF NOT (public.tem_permissao('tela.venda_direta_novo', v_uid) OR public.tem_permissao('tela.venda_direta_gestao', v_uid)) THEN
    RAISE EXCEPTION 'Sem permissao para editar pedido do Site SP.' USING ERRCODE = '42501'; END IF;
  SELECT id, id_externo, origem, estagio, cancelado_em INTO v FROM pedidos WHERE id = p_pedido_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Expectativa do cliente so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL OR v.estagio = 'cancelado' THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo; END IF;
  IF v.estagio = 'entregue' THEN RAISE EXCEPTION 'Pedido % ja foi entregue.', v.id_externo; END IF;
  RETURN public.fn_vd_aplicar_expectativa_cliente(v.id, p_data, false, v_uid, 'gaveta');
END $function$;
REVOKE ALL ON FUNCTION public.fn_vd_definir_expectativa_cliente(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_definir_expectativa_cliente(uuid, date) TO authenticated, service_role;

-- Novo parametro nas portas de criacao/edicao: troca de assinatura sem overload duplicado.
DO $do$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean)'::regprocedure) INTO d;
  n := replace(d, 'p_usar_haver boolean DEFAULT false)', 'p_usar_haver boolean DEFAULT false, p_data_expectativa_cliente date DEFAULT NULL::date)');
  n := replace(n,
    '  SELECT count(*) INTO v_n FROM pedido_itens WHERE pedido_id = v_pedido;',
    $s$  IF p_data_expectativa_cliente IS NOT NULL THEN
    PERFORM public.fn_vd_aplicar_expectativa_cliente(v_pedido, p_data_expectativa_cliente, true, v_uid, 'criacao');
  END IF;
  SELECT count(*) INTO v_n FROM pedido_itens WHERE pedido_id = v_pedido;$s$);
  IF position('p_data_expectativa_cliente date DEFAULT' in n) = 0 OR position('''criacao''' in n) = 0 THEN
    RAISE EXCEPTION 'criar_pedido_venda_direta: trecho esperado nao encontrado';
  END IF;
  DROP FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean);
  EXECUTE n;

  SELECT pg_get_functiondef('public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text)'::regprocedure) INTO d;
  n := replace(d, 'p_motivo text, p_meio text DEFAULT NULL::text)',
    'p_motivo text, p_meio text DEFAULT NULL::text, p_data_expectativa_cliente date DEFAULT NULL::date, p_alterar_expectativa boolean DEFAULT false)');
  n := replace(n,
    $s$      v_uid, 'humano', 'pedido');
  END IF;

  IF v_mudou THEN$s$,
    $s$      v_uid, 'humano', 'pedido');
  END IF;
  IF coalesce(p_alterar_expectativa, false) THEN
    PERFORM public.fn_vd_aplicar_expectativa_cliente(v.id, p_data_expectativa_cliente, false, v_uid, 'edicao');
  END IF;

  IF v_mudou THEN$s$);
  IF position('p_alterar_expectativa boolean DEFAULT' in n) = 0 OR position('''edicao''' in n) = 0 THEN
    RAISE EXCEPTION 'vd_editar_pedido: trecho esperado nao encontrado';
  END IF;
  DROP FUNCTION public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text);
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_vd_criar(uuid,text,text,jsonb,jsonb,jsonb,text,text,jsonb)'::regprocedure) INTO d;
  n := replace(d, 'p_bonificacao jsonb DEFAULT NULL::jsonb)', 'p_bonificacao jsonb DEFAULT NULL::jsonb, p_data_expectativa_cliente date DEFAULT NULL::date)');
  n := replace(n, 'p_observacao => p_observacao, p_bonificacao => p_bonificacao);',
    'p_observacao => p_observacao, p_bonificacao => p_bonificacao, p_data_expectativa_cliente => p_data_expectativa_cliente);');
  IF position('p_data_expectativa_cliente => p_data_expectativa_cliente' in n) = 0 OR position('p_data_expectativa_cliente date DEFAULT' in n) = 0 THEN
    RAISE EXCEPTION 'fn_balcao_vd_criar: trecho esperado nao encontrado';
  END IF;
  DROP FUNCTION public.fn_balcao_vd_criar(uuid,text,text,jsonb,jsonb,jsonb,text,text,jsonb);
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_vd_editar(uuid,uuid,jsonb,jsonb,text,text,text)'::regprocedure) INTO d;
  n := replace(d, 'p_motivo text, p_meio text DEFAULT NULL::text)',
    'p_motivo text, p_meio text DEFAULT NULL::text, p_data_expectativa_cliente date DEFAULT NULL::date, p_alterar_expectativa boolean DEFAULT false)');
  n := replace(n, 'p_observacao, p_motivo, p_meio);', 'p_observacao, p_motivo, p_meio, p_data_expectativa_cliente, p_alterar_expectativa);');
  IF position('p_meio, p_data_expectativa_cliente, p_alterar_expectativa)' in n) = 0 OR position('p_alterar_expectativa boolean DEFAULT' in n) = 0 THEN
    RAISE EXCEPTION 'fn_balcao_vd_editar: trecho esperado nao encontrado';
  END IF;
  DROP FUNCTION public.fn_balcao_vd_editar(uuid,uuid,jsonb,jsonb,text,text,text);
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_pedido_detalhe(uuid,uuid)'::regprocedure) INTO d;
  n := replace(d, $s$'cancelado_em', p.cancelado_em),$s$,
    $s$'cancelado_em', p.cancelado_em, 'data_expectativa_cliente', p.data_expectativa_cliente,
       'instrucao_expedicao', p.instrucao_expedicao, 'observacao_pedido', p.observacao_pedido),$s$);
  IF n = d THEN RAISE EXCEPTION 'fn_balcao_pedido_detalhe: trecho esperado nao encontrado'; END IF;
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_meus_pedidos(uuid,integer,text)'::regprocedure) INTO d;
  n := replace(d, $s$'vendedor_nome', g.vendedor_nome, 'eh_dono'$s$,
    $s$'vendedor_nome', g.vendedor_nome, 'data_expectativa_cliente', p.data_expectativa_cliente,
           'instrucao_expedicao', p.instrucao_expedicao, 'observacao_pedido', p.observacao_pedido, 'eh_dono'$s$);
  IF n = d THEN RAISE EXCEPTION 'fn_balcao_meus_pedidos: trecho esperado nao encontrado'; END IF;
  EXECUTE n;
END $do$;

REVOKE ALL ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text,date,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text,date,boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_balcao_vd_criar(uuid,text,text,jsonb,jsonb,jsonb,text,text,jsonb,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_balcao_vd_criar(uuid,text,text,jsonb,jsonb,jsonb,text,text,jsonb,date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_balcao_vd_editar(uuid,uuid,jsonb,jsonb,text,text,text,date,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_balcao_vd_editar(uuid,uuid,jsonb,jsonb,text,text,text,date,boolean) TO authenticated, service_role;

DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_viewdef('public.vw_venda_direta_gestao'::regclass);
  n := replace(d, 'p.instrucao_expedicao,', E'p.instrucao_expedicao,\n            p.data_expectativa_cliente,');
  n := replace(n, 'b.instrucao_expedicao,', E'b.instrucao_expedicao,\n            b.data_expectativa_cliente,');
  n := replace(n, 'c.instrucao_expedicao,', E'c.instrucao_expedicao,\n            c.data_expectativa_cliente,');
  n := replace(n, E'    k.instrucao_expedicao\n', E'    k.instrucao_expedicao,\n    k.data_expectativa_cliente\n');
  IF n = d OR position('k.data_expectativa_cliente' in n) = 0 OR position('p.data_expectativa_cliente' in n) = 0 THEN
    RAISE EXCEPTION 'vw_venda_direta_gestao: trecho esperado nao encontrado';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker=true) AS ' || rtrim(n, E'; \n');
END $do$;