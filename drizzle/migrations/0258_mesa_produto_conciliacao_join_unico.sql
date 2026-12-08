SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE d text;
BEGIN
  d := pg_get_viewdef('public.vw_produto_mesa_v2'::regclass,true);
  IF position('LEFT JOIN vw_produto_conciliacao_360 c ON c.sku = l.sku' IN d) = 0 THEN RAISE EXCEPTION 'Junção da conciliação à Mesa não encontrada'; END IF;
  d := replace(d, 'LEFT JOIN vw_produto_conciliacao_360 c ON c.sku = l.sku', 'LEFT JOIN conciliacao c ON c.sku = l.sku');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_produto_mesa_v2 WITH (security_invoker = true) AS WITH conciliacao AS MATERIALIZED (SELECT * FROM public.vw_produto_conciliacao_360) ' || rtrim(d,';');
END $migration$;