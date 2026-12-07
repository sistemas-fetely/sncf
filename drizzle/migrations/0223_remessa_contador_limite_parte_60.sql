SET LOCAL lock_timeout = '3s';
DO $$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
   WHERE s.nspname='public' AND p.proname='fn_remessa_contador_iniciar';
  IF d IS NULL OR position('p_limite_parte_mb integer DEFAULT 150' in d) = 0 THEN
    RAISE EXCEPTION 'fn_remessa_contador_iniciar: padrão 150 não encontrado';
  END IF;
  n := replace(d, 'p_limite_parte_mb integer DEFAULT 150', 'p_limite_parte_mb integer DEFAULT 60');
  EXECUTE n;
END $$;