SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; a text := E'v_fonte := ''correios_api'';';
BEGIN
  d := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);
  IF position(a in d) = 0 THEN RAISE EXCEPTION 'trecho correios_api nao encontrado'; END IF;
  EXECUTE replace(d, a, E'v_fonte := ''api'';');
END $do$;