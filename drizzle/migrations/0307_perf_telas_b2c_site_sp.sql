-- PERF-TELAS-B2C-SITE-SP (11/12/2026): Pedidos Site SP e B2C estourando statement_timeout.
-- vw_venda_direta_gestao: falta no Site SP calcula o estoque uma vez (CTE falta_sp), transportadora por id.
-- vw_b2c_sugestao_cd: saldo por CD calculado uma vez (CTE est).
-- Mesmas colunas e mesmo resultado. Pula se ja aplicado; falha alto se a view mudou ou se o patch divergir.

DO $m$
DECLARE v text := pg_get_viewdef('public.vw_b2c_sugestao_cd'::regclass); i int; j int;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  IF position('est AS MATERIALIZED' in v) > 0 THEN RETURN; END IF;
  IF md5(v) <> 'dcf8f091ae77492f3a3d4cbd06f0ff4d' THEN RAISE EXCEPTION 'vw_b2c_sugestao_cd mudou desde o diagnostico (md5 %)', md5(v); END IF;
  IF position(E'\n        ), saldo AS (' in v) = 0 THEN RAISE EXCEPTION 'vw_b2c_sugestao_cd: ancora nao encontrada'; END IF;
  v := replace(v, E'\n        ), saldo AS (', E'\n        ), est AS MATERIALIZED (\n         SELECT ec.sku,\n            ec.centro_id,\n            sum(ec.disponivel) AS disponivel\n           FROM vw_estoque_centro ec\n          WHERE (ec.sku IN ( SELECT itens.sku\n                   FROM itens))\n          GROUP BY ec.sku, ec.centro_id\n        ), saldo AS (');
  IF position(E'COALESCE(( SELECT sum(ec.disponivel) AS sum\n                   FROM vw_estoque_centro ec\n                  WHERE ((ec.sku = it.sku) AND (ec.centro_id = c.id))), (0)::numeric)' in v) = 0 THEN RAISE EXCEPTION 'vw_b2c_sugestao_cd: ancora nao encontrada'; END IF;
  v := replace(v, E'COALESCE(( SELECT sum(ec.disponivel) AS sum\n                   FROM vw_estoque_centro ec\n                  WHERE ((ec.sku = it.sku) AND (ec.centro_id = c.id))), (0)::numeric)', E'COALESCE(e.disponivel, (0)::numeric)');
  IF position(E'           FROM (itens it\n             CROSS JOIN centros c)\n' in v) = 0 THEN RAISE EXCEPTION 'vw_b2c_sugestao_cd: ancora nao encontrada'; END IF;
  v := replace(v, E'           FROM (itens it\n             CROSS JOIN centros c)\n', E'           FROM ((itens it\n             CROSS JOIN centros c)\n             LEFT JOIN est e ON (((e.sku = it.sku) AND (e.centro_id = c.id))))\n');
  IF md5(v) <> '7af546dc32af0641afac6383afa7cd5c' THEN RAISE EXCEPTION 'vw_b2c_sugestao_cd: patch divergente (md5 %)', md5(v); END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_b2c_sugestao_cd WITH (security_invoker = true) AS' || v;
END $m$;

DO $m$
DECLARE v text := pg_get_viewdef('public.vw_venda_direta_gestao'::regclass); i int; j int;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  IF position('falta_sp AS MATERIALIZED' in v) > 0 THEN RETURN; END IF;
  IF md5(v) <> 'ce9495066956e87397c05e4eb308c30b' THEN RAISE EXCEPTION 'vw_venda_direta_gestao mudou desde o diagnostico (md5 %)', md5(v); END IF;
  i := position(E'                        CASE\n                            WHEN ((b.estagio = ANY (ARRAY[''pre_faturamento''::text, ''pre_separacao''::text, ''em_separacao''::text])) AND (b.cancelado_em IS NULL)) THEN ( SELECT jsonb_agg(' in v); j := position(E'END AS faltando_site_sp' in v);
  IF i = 0 OR j <= i THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora faltando_site_sp'; END IF;
  v := left(v, i - 1) || E'                    fal.j AS faltando_site_sp' || substr(v, j + 23);
  IF position(E'\n                ), calc AS (' in v) = 0 THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora nao encontrada'; END IF;
  v := replace(v, E'\n                ), calc AS (', E'\n                ), falta_sp AS MATERIALIZED (\n                 SELECT pi.pedido_id,\n                    jsonb_agg(jsonb_build_object(''sku'', pi.sku, ''quantidade'', pi.quantidade, ''saldo_site_sp'', COALESCE(ec.fiscal_sadio, (0)::numeric))) AS j\n                   FROM ((pedidos px\n                     JOIN pedido_itens pi ON ((pi.pedido_id = px.id)))\n                     LEFT JOIN vw_estoque_centro ec ON (((ec.sku = pi.sku) AND (ec.centro_id = COALESCE(px.origem_centro_id, ( SELECT cs.id\n                           FROM centro_distribuicao cs\n                          WHERE (cs.codigo = ''SITE-SP''::text)))))))\n                  WHERE ((px.origem = ''venda_direta''::text) AND (px.estagio = ANY (ARRAY[''pre_faturamento''::text, ''pre_separacao''::text, ''em_separacao''::text])) AND (px.cancelado_em IS NULL) AND (COALESCE(ec.fiscal_sadio, (0)::numeric) < pi.quantidade))\n                  GROUP BY pi.pedido_id\n                ), calc AS (');
  IF position(E') pl ON (true))\n                ), cls AS (' in v) = 0 THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora nao encontrada'; END IF;
  v := replace(v, E') pl ON (true))\n                ), cls AS (', E') pl ON (true))\n                     LEFT JOIN falta_sp fal ON ((fal.pedido_id = b.id))\n                ), cls AS (');
  IF position(E'    COALESCE(NULLIF(btrim(tp.nome_fantasia), ''''::text), tp.razao_social) AS transportadora_nome,' in v) = 0 THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora nao encontrada'; END IF;
  v := replace(v, E'    COALESCE(NULLIF(btrim(tp.nome_fantasia), ''''::text), tp.razao_social) AS transportadora_nome,', E'    ( SELECT COALESCE(NULLIF(btrim(tp.nome_fantasia), ''''::text), tp.razao_social) AS "coalesce"\n           FROM parceiros_comerciais tp\n          WHERE (tp.id =\n                CASE\n                    WHEN ((g.endereco_entrega ->> ''transportadora_id''::text) ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$''::text) THEN ((g.endereco_entrega ->> ''transportadora_id''::text))::uuid\n                    ELSE NULL::uuid\n                END)) AS transportadora_nome,');
  IF position(E'   FROM (( WITH base AS (' in v) = 0 THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora nao encontrada'; END IF;
  v := replace(v, E'   FROM (( WITH base AS (', E'   FROM ( WITH base AS (');
  i := position(E'\n     LEFT JOIN parceiros_comerciais tp ON' in v);
  IF i = 0 THEN RAISE EXCEPTION 'vw_venda_direta_gestao: ancora tp'; END IF;
  v := left(v, i - 1) || ';';
  IF md5(v) <> '918d367417be9f3441f3bb33db6aeffe' THEN RAISE EXCEPTION 'vw_venda_direta_gestao: patch divergente (md5 %)', md5(v); END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker = true) AS' || v;
END $m$;