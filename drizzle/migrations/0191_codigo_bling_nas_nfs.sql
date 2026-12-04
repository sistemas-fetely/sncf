SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.fn_refaturar_dados_nf_substituta(uuid)'::regprocedure);
  n := replace(d, $q$'sku', e->>'codigo', 'descricao'$q$, $q$'sku', public.fn_produto_codigo_externo(e->>'codigo'), 'descricao'$q$);
  n := replace(n, $q$'sku', i->>'sku', 'descricao'$q$, $q$'sku', public.fn_produto_codigo_externo(i->>'sku'), 'descricao'$q$);
  IF n = d OR position('fn_produto_codigo_externo(e->>' in n) = 0 OR position('fn_produto_codigo_externo(i->>' in n) = 0 THEN
    RAISE EXCEPTION 'patch fn_refaturar_dados_nf_substituta não casou';
  END IF;
  EXECUTE n;
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p WHERE p.proname = 'fn_devolucao_dados_nf' AND p.pronamespace = 'public'::regnamespace;
  n := replace(d, $q$jsonb_build_object('sku', di.sku,$q$, $q$jsonb_build_object('sku', public.fn_produto_codigo_externo(di.sku),$q$);
  IF n = d THEN RAISE EXCEPTION 'patch fn_devolucao_dados_nf não casou'; END IF;
  EXECUTE n;
END $do$;