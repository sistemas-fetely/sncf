SET LOCAL lock_timeout = '3s';
DO $x$ DECLARE d text; BEGIN
  d := pg_get_viewdef('public.vw_produto_conciliacao'::regclass);
  IF position('COALESCE(k.n_candidatos, 0) AS bling_n_cards' in d) = 0 THEN RAISE EXCEPTION 'trecho bling_n_cards não encontrado'; END IF;
  d := replace(d, 'COALESCE(k.n_candidatos, 0) AS bling_n_cards',
    'GREATEST(COALESCE(k.n_candidatos, 0), ( SELECT count(*)::integer FROM produtos pb WHERE pb.ativo AND upper(btrim(pb.codigo)) IN (upper(p.codigo_externo), upper(p.sku)))) AS bling_n_cards');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_produto_conciliacao WITH (security_invoker = true) AS ' || rtrim(d, ';');
END $x$;