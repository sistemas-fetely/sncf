SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_vd_separar_instrucao(p_obs text)
RETURNS TABLE(instrucao text, observacao text)
LANGUAGE sql IMMUTABLE
SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH entrada AS (
    SELECT CASE WHEN left(p_obs, 11) = 'EXPEDIÇÃO: ' THEN substr(p_obs, 12) ELSE NULL END AS corpo
  )
  SELECT
    CASE WHEN corpo IS NULL THEN NULL ELSE nullif(btrim(CASE
      WHEN strpos(corpo, E'\n\n') > 0 THEN left(corpo, strpos(corpo, E'\n\n') - 1)
      ELSE corpo END), '') END AS instrucao,
    CASE
      WHEN corpo IS NULL THEN p_obs
      WHEN strpos(corpo, E'\n\n') = 0 THEN NULL
      ELSE nullif(btrim(substr(corpo, strpos(corpo, E'\n\n') + 2)), '')
    END AS observacao
  FROM entrada
$function$;

DO $do$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean)'::regprocedure) INTO d;
  n := replace(d,
    'v_decl jsonb; v_cfg vd_modo_modal%ROWTYPE; v_email text;',
    'v_decl jsonb; v_cfg vd_modo_modal%ROWTYPE; v_email text; v_instrucao text; v_observacao text;');
  n := replace(n,
    '  v_total := (v_calc->>''valor_total'')::numeric;',
    $s$  SELECT s.instrucao, s.observacao INTO v_instrucao, v_observacao
    FROM public.fn_vd_separar_instrucao(p_observacao) s;
  v_total := (v_calc->>'valor_total')::numeric;$s$);
  n := replace(n,
    'origem_centro_id, observacao_pedido, itens_json, desconto_pct, vendedor_id)',
    'origem_centro_id, observacao_pedido, instrucao_expedicao, itens_json, desconto_pct, vendedor_id)');
  n := replace(n,
    $s$nullif(concat_ws(' · ', nullif(p_observacao,''), v_calc->>'obs_beneficio', CASE WHEN p_haver_id IS NOT NULL OR coalesce(p_usar_haver,false) THEN 'Crédito do cliente aplicado' END), ''), v_calc->'itens_json'$s$,
    $s$nullif(concat_ws(' · ', nullif(v_observacao,''), v_calc->>'obs_beneficio', CASE WHEN p_haver_id IS NOT NULL OR coalesce(p_usar_haver,false) THEN 'Crédito do cliente aplicado' END), ''), v_instrucao, v_calc->'itens_json'$s$);
  n := replace(n,
    '  SELECT count(*) INTO v_n FROM pedido_itens WHERE pedido_id = v_pedido;',
    $s$  IF v_instrucao IS NOT NULL THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
    VALUES (v_pedido, 'instrucao_expedicao_definida', 'Instrução para expedição: ' || v_instrucao,
      jsonb_build_object('antes', NULL::text, 'depois', v_instrucao, 'vendedor_id', p_vendedor_id), false,
      v_uid, 'humano', 'pedido');
  END IF;
  SELECT count(*) INTO v_n FROM pedido_itens WHERE pedido_id = v_pedido;$s$);
  IF n = d OR position('observacao_pedido, instrucao_expedicao, itens_json' in n) = 0
     OR position('nullif(v_observacao,'''')' in n) = 0
     OR position('v_uid, ''humano'', ''pedido''' in n) = 0 THEN
    RAISE EXCEPTION 'criar_pedido_venda_direta: trecho esperado nao encontrado';
  END IF;
  EXECUTE n;

  SELECT pg_get_functiondef('public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text)'::regprocedure) INTO d;
  n := replace(d,
    'v_credito numeric := public.fn_vd_credito_aplicado(p_pedido_id);',
    'v_credito numeric := public.fn_vd_credito_aplicado(p_pedido_id); v_instrucao text; v_observacao text;');
  n := replace(n,
    'p.valor_bruto, p.valor_frete, p.endereco_entrega, p.observacao_pedido, p.itens_json',
    'p.valor_bruto, p.valor_frete, p.endereco_entrega, p.observacao_pedido, p.itens_json, p.vendedor_id, p.instrucao_expedicao');
  n := replace(n,
    '  UPDATE pedidos SET valor_bruto = (v_calc->>''valor_itens'')::numeric,',
    $s$  SELECT s.instrucao, s.observacao INTO v_instrucao, v_observacao
    FROM public.fn_vd_separar_instrucao(p_observacao) s;
  UPDATE pedidos SET valor_bruto = (v_calc->>'valor_itens')::numeric,$s$);
  n := replace(n,
    $s$         observacao_pedido = nullif(concat_ws(' · ', nullif(p_observacao,''), v_calc->>'obs_beneficio'), '')
   WHERE id = v.id;$s$,
    $s$         observacao_expedicao = nullif(concat_ws(' · ', nullif(v_observacao,''), v_calc->>'obs_beneficio'), ''),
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
  END IF;$s$);
  IF n = d OR position('p.vendedor_id, p.instrucao_expedicao' in n) = 0
     OR position('instrucao_expedicao_lida_por = CASE' in n) = 0
     OR position('jsonb_build_object(''antes'', v.instrucao_expedicao, ''depois'', v_instrucao, ''vendedor_id''' in n) = 0 THEN
    RAISE EXCEPTION 'vd_editar_pedido: trecho esperado nao encontrado';
  END IF;
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_pedido_detalhe(uuid,uuid)'::regprocedure) INTO d;
  n := replace(d,
    $s$'observacao', p.observacao_pedido,$s$,
    $s$'observacao', CASE
      WHEN p.instrucao_expedicao IS NOT NULL THEN 'EXPEDIÇÃO: ' || p.instrucao_expedicao ||
        CASE WHEN p.observacao_pedido IS NOT NULL THEN E'\n\n' || p.observacao_pedido ELSE '' END
      ELSE p.observacao_pedido END,$s$);
  IF n = d OR position('WHEN p.instrucao_expedicao IS NOT NULL THEN ''EXPEDIÇÃO: ''' in n) = 0 THEN
    RAISE EXCEPTION 'fn_balcao_pedido_detalhe: trecho esperado nao encontrado';
  END IF;
  EXECUTE n;

  SELECT pg_get_functiondef('public.fn_balcao_vd_criar(uuid,text,text,jsonb,jsonb,jsonb,text,text,jsonb)'::regprocedure) INTO d;
  n := replace(d,
    $s$  UPDATE pedido_eventos
     SET metadata = coalesce(metadata,'{}'::jsonb)$s$,
    $s$  UPDATE pedido_eventos
     SET metadata = coalesce(metadata,'{}'::jsonb) || jsonb_build_object('vendedor_id', v_vend)
   WHERE pedido_id = v_pedido AND tipo_evento = 'instrucao_expedicao_definida';

  UPDATE pedido_eventos
     SET metadata = coalesce(metadata,'{}'::jsonb)$s$);
  IF n = d OR position('tipo_evento = ''instrucao_expedicao_definida''' in n) = 0 THEN
    RAISE EXCEPTION 'fn_balcao_vd_criar: trecho esperado nao encontrado';
  END IF;
  EXECUTE n;

  d := pg_get_viewdef('public.vw_venda_direta_gestao'::regclass, true);
  n := replace(d, 'p.observacao_pedido,', E'p.observacao_pedido,\n            p.instrucao_expedicao,');
  n := replace(n, 'b.observacao_pedido,', E'b.observacao_pedido,\n            b.instrucao_expedicao,');
  n := replace(n, 'c.observacao_pedido,', E'c.observacao_pedido,\n            c.instrucao_expedicao,');
  n := replace(n,
    'round(k.valor_liquido - fn_vd_credito_aplicado(k.id), 2) AS valor_a_pagar',
    E'round(k.valor_liquido - fn_vd_credito_aplicado(k.id), 2) AS valor_a_pagar,\n    k.instrucao_expedicao');
  IF n = d OR position('k.instrucao_expedicao' in n) = 0 THEN
    RAISE EXCEPTION 'vw_venda_direta_gestao: trecho esperado nao encontrado';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker=true) AS ' || rtrim(n, E'; \n');
END $do$;

WITH alvo AS (
  SELECT p.id, p.vendedor_id, substr(p.observacao_pedido, 12) AS corpo
    FROM public.pedidos p
   WHERE p.origem = 'venda_direta'
     AND p.observacao_pedido LIKE 'EXPEDIÇÃO: %'
     AND p.instrucao_expedicao IS NULL
), cortado AS (
  SELECT a.id, a.vendedor_id, a.corpo,
         strpos(a.corpo, E'\n\n') AS quebra,
         strpos(a.corpo, ' · ') AS beneficio
    FROM alvo a
), separado AS (
  SELECT c.id, c.vendedor_id,
         nullif(btrim(CASE
           WHEN c.quebra = 0 AND c.beneficio = 0 THEN c.corpo
           WHEN c.quebra = 0 THEN left(c.corpo, c.beneficio - 1)
           WHEN c.beneficio = 0 THEN left(c.corpo, c.quebra - 1)
           ELSE left(c.corpo, least(c.quebra, c.beneficio) - 1)
         END), '') AS instrucao,
         nullif(btrim(CASE WHEN c.quebra = 0 AND c.beneficio = 0 THEN ''
           WHEN c.quebra > 0 AND (c.beneficio = 0 OR c.quebra < c.beneficio) THEN substr(c.corpo, c.quebra + 2)
           ELSE substr(c.corpo, c.beneficio + 3)
         END), '') AS observacao
    FROM cortado c
), atualizado AS (
  UPDATE public.pedidos p
     SET instrucao_expedicao = s.instrucao,
         observacao_pedido = s.observacao
    FROM separado s
   WHERE p.id = s.id AND s.instrucao IS NOT NULL
  RETURNING p.id, p.vendedor_id, p.instrucao_expedicao
)
INSERT INTO public.pedido_eventos
  (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
SELECT a.id, 'instrucao_expedicao_definida',
       'Instrução para expedição: ' || a.instrucao_expedicao,
       jsonb_build_object('origem', 'backfill', 'vendedor_id', a.vendedor_id), false,
       NULL, 'humano', 'pedido'
  FROM atualizado a;