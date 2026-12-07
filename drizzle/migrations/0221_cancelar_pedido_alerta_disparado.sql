SET LOCAL lock_timeout = '3s';
DO $$
DECLARE d text; n int;
BEGIN
  d := pg_get_functiondef('public.cancelar_pedido(uuid,text,boolean)'::regprocedure);
  SELECT count(*) INTO n FROM regexp_matches(d, '''alerta''', 'g');
  IF n <> 1 THEN RAISE EXCEPTION 'esperado 1 literal alerta, achado %', n; END IF;
  EXECUTE replace(d, '''alerta''', '''alerta_disparado''');
END $$;