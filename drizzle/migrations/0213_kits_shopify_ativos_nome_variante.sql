SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text := pg_get_viewdef('public.vw_kit_shopify_situacao'::regclass, true);
BEGIN
  d := replace(d, 'COALESCE(o.nome, p.title) AS nome,',
    $$CASE WHEN (SELECT count(*) FROM compostos c2 WHERE c2.product_id = c.product_id) > 1 AND NULLIF(v.j ->> 'title', '') IS NOT NULL AND (v.j ->> 'title') <> 'Default Title' THEN COALESCE(o.nome, p.title) || ' — ' || (v.j ->> 'title') ELSE COALESCE(o.nome, p.title) END AS nome,$$);
  d := replace(d, 'FROM fonte f;', 'FROM fonte f WHERE f.sku IS NOT NULL OR f.ativo IS TRUE;');
  IF d NOT LIKE '%Default Title%' OR d NOT LIKE '%f.ativo IS TRUE%' THEN RAISE EXCEPTION 'definição da view mudou; ajuste não aplicado'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_kit_shopify_situacao AS ' || d;
END $do$;