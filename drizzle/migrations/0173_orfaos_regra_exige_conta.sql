SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
DO $migration$
DECLARE v_sql text; v_trecho text;
BEGIN
  SELECT pg_get_functiondef('public.fn_orfao_nao_recebivel(uuid,text,text,boolean,text)'::regprocedure) INTO v_sql;
  v_trecho := '  IF coalesce(p_aprender, false) THEN';
  IF (length(v_sql)-length(replace(v_sql,v_trecho,'')))/length(v_trecho) <> 1 THEN RAISE EXCEPTION 'Trecho de aprendizado inesperado'; END IF;
  v_sql := replace(v_sql, v_trecho, v_trecho || E'\n    IF v_m.conta_bancaria_id IS NULL THEN\n      RETURN jsonb_build_object(''ok'', false, ''erro'', ''Movimentação sem conta bancária — não é possível criar regra.'');\n    END IF;');
  EXECUTE v_sql;
  SELECT pg_get_functiondef('public.fn_orfao_padrao_previa(uuid,text)'::regprocedure) INTO v_sql;
  v_trecho := '  WITH casam AS (';
  IF (length(v_sql)-length(replace(v_sql,v_trecho,'')))/length(v_trecho) <> 1 THEN RAISE EXCEPTION 'Trecho de prévia inesperado'; END IF;
  v_sql := replace(v_sql, v_trecho, E'  IF v_conta IS NULL THEN\n    RETURN jsonb_build_object(''ok'', false, ''erro'', ''Movimentação sem conta bancária — não é possível criar regra.'');\n  END IF;\n' || v_trecho);
  EXECUTE v_sql;
END $migration$;