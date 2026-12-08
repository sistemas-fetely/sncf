SET LOCAL lock_timeout = '3s';
DO $x$ DECLARE d text; BEGIN
  d := pg_get_functiondef('public.fn_bling_card_fora_codigo_alertar(timestamptz)'::regprocedure);
  IF position('?canal=Bling' in d) = 0 THEN RAISE EXCEPTION 'link não encontrado'; END IF;
  EXECUTE replace(d, '?canal=Bling', '?sistema=Bling');
END $x$;