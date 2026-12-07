SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; a text := E'    v_end := v_end || jsonb_build_object(''transportadora_id'', v_op->>''transportadora_id'');';
BEGIN
  d := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);
  IF position(a in d) = 0 THEN RAISE EXCEPTION 'trecho nao encontrado'; END IF;
  EXECUTE replace(d, a, E'    v_end := (v_end - ''servico'') || jsonb_build_object(''transportadora_id'', v_op->>''transportadora_id'');');
END $do$;