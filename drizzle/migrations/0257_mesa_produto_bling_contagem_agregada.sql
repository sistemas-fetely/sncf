SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE d text; antigo text := $old$GREATEST(0, ( SELECT count(*)::integer AS count
                   FROM produtos pb
                  WHERE pb.ativo AND (upper(btrim(pb.codigo)) = ANY (ARRAY[upper(p.codigo_externo), upper(p.sku)])))) AS bling_n_cards$old$;
BEGIN
  d := pg_get_viewdef('public.vw_produto_conciliacao'::regclass, true);
  IF position(antigo IN d) = 0 THEN RAISE EXCEPTION 'Contagem correlacionada bling_n_cards não encontrada'; END IF;
  d := replace(d, antigo, '(COALESCE(bc_cod.n, 0) + CASE WHEN upper(p.sku) IS DISTINCT FROM upper(p.codigo_externo) THEN COALESCE(bc_sku.n, 0) ELSE 0 END)::integer AS bling_n_cards');
  IF position('WITH bling AS (' IN d) = 0 OR position(E'FROM sncf_produtos p\n' IN d) = 0 THEN RAISE EXCEPTION 'Estrutura da view de conciliação inesperada'; END IF;
  d := replace(d, 'WITH bling AS (', 'WITH bling_contagem AS MATERIALIZED (SELECT upper(btrim(pb.codigo)) AS codigo, count(*)::integer AS n FROM public.produtos pb WHERE pb.ativo GROUP BY upper(btrim(pb.codigo))), bling AS (');
  d := replace(d, E'FROM sncf_produtos p\n', E'FROM sncf_produtos p\n             LEFT JOIN bling_contagem bc_cod ON bc_cod.codigo = upper(p.codigo_externo)\n             LEFT JOIN bling_contagem bc_sku ON bc_sku.codigo = upper(p.sku)\n');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_produto_conciliacao WITH (security_invoker = true) AS ' || rtrim(d, ';');
END $migration$;