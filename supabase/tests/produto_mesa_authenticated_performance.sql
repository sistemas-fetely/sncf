-- Run in a privileged session; no persistent data or permissions are changed.
-- Real non-super-admin identities with existing product-read access, no service-role timing.
BEGIN;
SET LOCAL statement_timeout = '25s';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE u uuid; inicio timestamptz; elapsed numeric; r jsonb;
BEGIN
  FOREACH u IN ARRAY ARRAY['38f2934a-520f-4831-adaa-b369cdd32966'::uuid, '04cd27c6-f031-4547-b2cf-c69b72e4d66f'::uuid]
  LOOP
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',u,'role','authenticated')::text, true);
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM u THEN RAISE EXCEPTION 'Identidade de teste incorreta'; END IF;
    IF public.has_role(u, 'super_admin'::public.app_role) THEN RAISE EXCEPTION 'Usuário de teste virou super_admin: %', u; END IF;
    IF NOT public.pode_ler_tabela('produtos',u) THEN RAISE EXCEPTION 'Usuário sem acesso aos dados de produtos: %',u; END IF;
    inicio := clock_timestamp();
    r := public.fn_mesa_produto('{"pagina":1,"tamanho":50}'::jsonb);
    elapsed := extract(epoch from clock_timestamp() - inicio);
    IF elapsed > 3 THEN RAISE EXCEPTION 'Mesa authenticated passou de 3 s: usuário %, tempo %',u,elapsed; END IF;
    IF (r->>'total')::int < 1 OR jsonb_array_length(r->'linhas') <> 50 THEN RAISE EXCEPTION 'Mesa vazia/incompleta: %',u; END IF;
    RAISE NOTICE 'Mesa authenticated %: % segundos',u,elapsed;
  END LOOP;
END $test$;
DO $plano$
DECLARE p jsonb;
BEGIN
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM public.vw_produto_mesa_v2' INTO p;
  IF EXISTS (SELECT 1 FROM jsonb_path_query(p,'$.** ? (@."Node Type" == "Materialize")') n
      WHERE (n->>'Actual Loops')::int >= 1000 AND (n->>'Actual Rows')::int >= 1000)
    THEN RAISE EXCEPTION 'Junção de produtos voltou ao Materialize 1411×1411'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_path_query(p,'$.** ? (@."Node Type" == "Hash Join")') n
      WHERE n->>'Hash Cond' LIKE '%c.sku%') THEN RAISE EXCEPTION 'Mesa não usa hash join para conciliação'; END IF;
  -- Both keys must use set joins; PostgreSQL may reuse an existing SKU sort with Merge Join.
  IF NOT EXISTS (SELECT 1 FROM jsonb_path_query(p,'$.** ? (@."Node Type" == "Hash Join" || @."Node Type" == "Merge Join")') n
      WHERE coalesce(n->>'Hash Cond',n->>'Merge Cond') LIKE '%bc_cod.codigo%')
    OR NOT EXISTS (SELECT 1 FROM jsonb_path_query(p,'$.** ? (@."Node Type" == "Hash Join" || @."Node Type" == "Merge Join")') n
      WHERE coalesce(n->>'Hash Cond',n->>'Merge Cond') LIKE '%bc_sku.codigo%')
    THEN RAISE EXCEPTION 'Contagem perdeu a junção agregada por código/SKU'; END IF;
END $plano$;
ROLLBACK;
