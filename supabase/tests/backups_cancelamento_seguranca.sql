-- Não lê dados pessoais nem altera registros: verifica somente estrutura e permissões.
DO $$
DECLARE nome text; alvo regclass; papel text; acao text;
BEGIN
  FOREACH nome IN ARRAY ARRAY['backup_concessao_vd0254_20261210','backup_fn_cancel_bonificado_20261210'] LOOP
    alvo := ('public.' || nome)::regclass;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=alvo) THEN RAISE EXCEPTION 'Proteção de linhas desativada: %',nome; END IF;
    FOREACH papel IN ARRAY ARRAY['anon','authenticated'] LOOP
      FOREACH acao IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
        IF has_table_privilege(papel,alvo,acao) THEN RAISE EXCEPTION 'Acesso cliente excessivo: % % %',nome,papel,acao; END IF;
      END LOOP;
    END LOOP;
    IF NOT has_table_privilege('service_role',alvo,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Manutenção perdeu acesso: %',nome; END IF;
  END LOOP;
END $$;
