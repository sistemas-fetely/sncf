SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; f text;
  g text := $g$
begin
  if auth.uid() is not null and not (public.has_role(auth.uid(),'super_admin') or public.has_role(auth.uid(),'auditor')) then
    raise exception 'Sem permissão: apenas super_admin ou auditor podem rodar/testar regras de auditoria' using errcode='42501';
  end if;
$g$;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.fn_auditoria_rodar(text,uuid,text,integer)','public.fn_auditoria_regra_testar(text,integer)','public.fn_auditoria_testar_todas(text,integer)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    IF position('Sem permissão: apenas super_admin ou auditor' in d) = 0 THEN
      d := regexp_replace(d, E'\nbegin\n', g ||
        CASE WHEN f LIKE '%rodar%' THEN E'  if auth.uid() is not null then p_user_id := auth.uid(); end if;\n' ELSE '' END, '');
      IF position('Sem permissão: apenas super_admin ou auditor' in d) = 0 THEN RAISE EXCEPTION 'guarda não inserida em %', f; END IF;
      EXECUTE d;
    END IF;
  END LOOP;
END $do$;
REVOKE EXECUTE ON FUNCTION public.fn_auditoria_rodar(text,uuid,text,integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fn_auditoria_regra_testar(text,integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fn_auditoria_testar_todas(text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_auditoria_rodar(text,uuid,text,integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_auditoria_regra_testar(text,integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_auditoria_testar_todas(text,integer) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.auth_dominio_permitido (
  dominio text PRIMARY KEY CHECK (dominio = lower(trim(dominio)) AND dominio <> ''),
  criado_em timestamptz NOT NULL DEFAULT now(),
  criado_por uuid
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_dominio_permitido TO authenticated;
GRANT ALL ON public.auth_dominio_permitido TO service_role;
ALTER TABLE public.auth_dominio_permitido ENABLE ROW LEVEL SECURITY;
CREATE POLICY auth_dominio_super_admin ON public.auth_dominio_permitido FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'super_admin')) WITH CHECK (public.has_role(auth.uid(),'super_admin'));
INSERT INTO public.auth_dominio_permitido (dominio) VALUES ('fetely.com.br'),('fetelycorp.com.br'),('fsime.com.br') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fn_auth_recusar_dominio_externo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.email IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.auth_dominio_permitido d
     WHERE d.dominio = lower(split_part(NEW.email,'@',2))) THEN
    RAISE EXCEPTION 'Cadastro permitido apenas para e-mails corporativos Fetely' USING errcode = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_auth_recusar_dominio_externo() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_auth_dominio_permitido ON auth.users;
CREATE TRIGGER trg_auth_dominio_permitido BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.fn_auth_recusar_dominio_externo();

DROP POLICY IF EXISTS "Reportes images are publicly readable" ON storage.objects;
CREATE POLICY "sistema_reportes_leitura" ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'sistema-reportes' AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.has_role(auth.uid(),'super_admin')
    OR public.tem_nivel(3::smallint)));

DROP POLICY IF EXISTS "Manage nfs_stage_documentos" ON public.nfs_stage_documentos;
CREATE POLICY nfs_stage_documentos_insert ON public.nfs_stage_documentos FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY nfs_stage_documentos_update ON public.nfs_stage_documentos FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY nfs_stage_documentos_delete ON public.nfs_stage_documentos FOR DELETE TO authenticated USING (true);
DROP POLICY IF EXISTS sp_venda_write ON public.safrapay_venda;
CREATE POLICY sp_venda_insert ON public.safrapay_venda FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY sp_venda_update ON public.safrapay_venda FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY sp_venda_delete ON public.safrapay_venda FOR DELETE TO authenticated USING (true);