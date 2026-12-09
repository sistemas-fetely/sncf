SET LOCAL lock_timeout = '3s';
DO $fix$
DECLARE v_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='fn_tiktok_status_preview' AND pg_get_function_identity_arguments(p.oid)='p_arquivo text, p_pedidos jsonb, p_sha text';
  IF v_def IS NULL OR position('c.estagio=v_ped.estagio' IN v_def)=0 OR position('c.estagio=''em_transporte''' IN v_def)=0 THEN
    RAISE EXCEPTION 'Âncora da coluna de estágio não encontrada na prévia TikTok';
  END IF;
  v_def:=replace(v_def,'c.estagio=v_ped.estagio','c.estagio_codigo=v_ped.estagio');
  v_def:=replace(v_def,'c.estagio=''em_transporte''','c.estagio_codigo=''em_transporte''');
  EXECUTE v_def;
END
$fix$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='fn_tiktok_status_preview' AND pg_get_functiondef(p.oid) LIKE '%c.estagio_codigo=v_ped.estagio%' AND pg_get_functiondef(p.oid) LIKE '%c.estagio_codigo=''em_transporte''%') THEN RAISE EXCEPTION 'Correção da coluna de estágio não confirmada'; END IF; END $$;