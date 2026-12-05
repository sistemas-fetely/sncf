SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.vd_editar_pedido(uuid,jsonb,jsonb,text,text,text)'::regprocedure) INTO d;
  n := replace(d, 'observacao_expedicao = nullif(', 'observacao_pedido = nullif(');
  IF n = d THEN RAISE EXCEPTION 'vd_editar_pedido: correcao do campo de observacao nao localizada'; END IF;
  EXECUTE n;
END $do$;