SET LOCAL lock_timeout = '3s';
DO $x$ DECLARE d text; BEGIN
  d := pg_get_viewdef('public.vw_produto_conciliacao'::regclass);
  IF position('GREATEST(COALESCE(k.n_candidatos, 0), ' in d) = 0 THEN RAISE EXCEPTION 'trecho bling_n_cards não encontrado'; END IF;
  d := replace(d, 'GREATEST(COALESCE(k.n_candidatos, 0), ', 'GREATEST(0, ');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_produto_conciliacao WITH (security_invoker = true) AS ' || rtrim(d, ';');
END $x$;