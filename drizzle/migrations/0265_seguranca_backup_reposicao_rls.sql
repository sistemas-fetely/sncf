SET LOCAL lock_timeout = '3s';
ALTER TABLE public.backup_vw_reposicao_sp_20261208 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.backup_vw_reposicao_sp_20261208 FROM PUBLIC, anon, authenticated;

DO $test$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.backup_vw_reposicao_sp_20261208'::regclass) THEN
    RAISE EXCEPTION 'Backup da reposicao continua sem RLS';
  END IF;
  IF has_table_privilege('anon', 'public.backup_vw_reposicao_sp_20261208', 'SELECT')
     OR has_table_privilege('authenticated', 'public.backup_vw_reposicao_sp_20261208', 'SELECT') THEN
    RAISE EXCEPTION 'Backup tecnico possui leitura pelo cliente; revisar antes de prosseguir';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.backup_vw_reposicao_sp_20261208', 'SELECT') THEN
    RAISE EXCEPTION 'Backup tecnico perdeu acesso do servico';
  END IF;
  RAISE NOTICE 'SEG-BACKUP: RLS ativa; acesso cliente removido; servico preservado';
END
$test$;