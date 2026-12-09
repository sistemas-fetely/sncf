-- Read-only regression guard for the selected technical-backup finding.
DO $test$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.backup_vw_reposicao_sp_20261208'::regclass) THEN
    RAISE EXCEPTION 'Backup da reposicao continua sem RLS';
  END IF;
  IF has_table_privilege('anon', 'public.backup_vw_reposicao_sp_20261208', 'SELECT')
     OR has_table_privilege('authenticated', 'public.backup_vw_reposicao_sp_20261208', 'SELECT') THEN
    RAISE EXCEPTION 'Backup tecnico possui leitura pelo cliente';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.backup_vw_reposicao_sp_20261208', 'SELECT') THEN
    RAISE EXCEPTION 'Backup tecnico perdeu acesso do servico';
  END IF;
  RAISE NOTICE 'SEG-BACKUP: RLS ativa; cliente bloqueado; servico preservado';
END
$test$;