SET LOCAL lock_timeout = '3s';
DO $x$ DECLARE d text; n int := 0;
  procedure_dummy int;
BEGIN
  d := pg_get_viewdef('public.vw_produto_imagem_final'::regclass);
  IF position('produto_foto.url
           FROM produto_foto' in d) = 0 THEN RAISE EXCEPTION 'propria nao encontrada'; END IF;
  d := replace(d, 'produto_foto.url
           FROM produto_foto', 'produto_foto.url,
            CASE WHEN produto_foto.url ~~ ''%/storage/v1/object/public/produto-fotos/%''::text THEN produto_foto.url ELSE NULL::text END AS url_local
           FROM produto_foto');
  IF position('COALESCE(pr.url, cp.url, fx.url,' in d) = 0 THEN RAISE EXCEPTION 'coalesce nao encontrado'; END IF;
  d := replace(d, 'COALESCE(pr.url, cp.url, fx.url,', 'COALESCE(pr.url_local, cp.url, pr.url, fx.url,');
  IF position(E'WHEN (pr.url IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''produto''::text' in d) = 0 THEN RAISE EXCEPTION 'case origem nao encontrado'; END IF;
  d := replace(d, E'WHEN (pr.url IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''produto''::text',
                  E'WHEN (pr.url_local IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''produto''::text\n            WHEN (pr.url IS NOT NULL) THEN ''propria''::text');
  IF position(E'WHEN (pr.url IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''sncf''::text' in d) = 0 THEN RAISE EXCEPTION 'case fonte nao encontrado'; END IF;
  d := replace(d, E'WHEN (pr.url IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''sncf''::text',
                  E'WHEN (pr.url_local IS NOT NULL) THEN ''propria''::text\n            WHEN (cp.url IS NOT NULL) THEN ''sncf''::text\n            WHEN (pr.url IS NOT NULL) THEN ''propria''::text');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_produto_imagem_final WITH (security_invoker = true) AS ' || rtrim(d, ';');
END $x$;