DO $mig$
DECLARE
  v_pj uuid;
  colab uuid[] := ARRAY['7359edd7-75f7-49ac-b481-c376de7372b7','3c0cf94b-5ba2-4213-96a7-e55b738953a8','789662d2-eaa2-41dd-8dfc-e6cec0f28d1c',
    'd4896b14-dc0e-405d-8f13-5d64ddfda92d','c1d3adfb-cf1c-42e1-96d8-9f4c32b9c9d8','c6b1e582-e1dd-489f-98fa-654872b227ff',
    '18d2c0f0-acd5-4151-8693-3cdcd4c4a494','798b9296-4c61-4771-9d95-f6444545a8ef','a133e236-b329-46fd-99a1-2e106909f714',
    '94570b3f-30c5-45cc-a235-14d1b2770058','8c5410e9-7087-48da-b3ad-6c7f0d63ac95']::uuid[];
  n_cls int;
BEGIN
  PERFORM set_config('lock_timeout', '15s', true);

  CREATE TABLE public.backup_ged_pastas_area_20261207 AS
    SELECT id, area_id, now() AS feito_em FROM public.ged_pastas WHERE id = ANY (colab);
  ALTER TABLE public.backup_ged_pastas_area_20261207 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.backup_ged_pastas_area_20261207 FROM anon, authenticated;
  SELECT id INTO v_pj FROM public.ged_areas WHERE codigo = 'colaborador_pj';
  UPDATE public.ged_pastas SET area_id = v_pj, updated_at = now() WHERE id = ANY (colab);
  GET DIAGNOSTICS n_cls = ROW_COUNT;

  EXECUTE $f$CREATE OR REPLACE FUNCTION public.fn_ged_pasta_colaborador(p_pasta uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $b$
      WITH RECURSIVE cadeia(id, parent_id, area_id, n) AS (
        SELECT p.id, p.parent_id, p.area_id, 1 FROM ged_pastas p WHERE p.id = p_pasta
        UNION ALL
        SELECT p.id, p.parent_id, p.area_id, c.n + 1 FROM ged_pastas p JOIN cadeia c ON p.id = c.parent_id WHERE c.n < 20)
      SELECT coalesce(bool_or(a.codigo IN ('colaborador_clt','colaborador_pj')), false)
        FROM cadeia c JOIN ged_areas a ON a.id = c.area_id;
    $b$$f$;
  EXECUTE $f$CREATE OR REPLACE FUNCTION public.fn_ve_tela(p_slug text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $b$
      SELECT has_role(auth.uid(), 'super_admin'::app_role)
          OR EXISTS (SELECT 1 FROM vw_concessao_viva c WHERE c.user_id = auth.uid() AND c.slug = p_slug AND c.pode_ver);
    $b$$f$;
  EXECUTE $f$CREATE OR REPLACE FUNCTION public.fn_ged_arquivo_permitido(p_name text)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $b$
      SELECT has_role(auth.uid(), 'super_admin'::app_role)
          OR ( (split_part(p_name, '/', 1) <> 'credito' OR fn_ve_tela('tela.credito'))
               AND NOT EXISTS (SELECT 1 FROM ged_documentos d
                                WHERE d.storage_path = p_name AND d.pasta_id IS NOT NULL
                                  AND fn_ged_pasta_colaborador(d.pasta_id) AND NOT is_rh(auth.uid())) );
    $b$$f$;
  REVOKE EXECUTE ON FUNCTION public.fn_ged_pasta_colaborador(uuid) FROM PUBLIC, anon;
  REVOKE EXECUTE ON FUNCTION public.fn_ve_tela(text) FROM PUBLIC, anon;
  REVOKE EXECUTE ON FUNCTION public.fn_ged_arquivo_permitido(text) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.fn_ged_pasta_colaborador(uuid) TO authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.fn_ve_tela(text) TO authenticated, service_role;
  GRANT EXECUTE ON FUNCTION public.fn_ged_arquivo_permitido(text) TO authenticated, service_role;

  CREATE POLICY ged_pastas_restrito_colaborador ON public.ged_pastas AS RESTRICTIVE FOR ALL TO authenticated
    USING (has_role(auth.uid(), 'super_admin'::app_role) OR is_rh(auth.uid()) OR NOT public.fn_ged_pasta_colaborador(id))
    WITH CHECK (has_role(auth.uid(), 'super_admin'::app_role) OR is_rh(auth.uid())
                OR NOT (area_id IN (SELECT a.id FROM public.ged_areas a WHERE a.codigo IN ('colaborador_clt','colaborador_pj'))
                        OR public.fn_ged_pasta_colaborador(parent_id)));
  CREATE POLICY ged_documentos_restrito ON public.ged_documentos AS RESTRICTIVE FOR ALL TO authenticated
    USING (has_role(auth.uid(), 'super_admin'::app_role) OR (
            (pasta_id IS NULL OR is_rh(auth.uid()) OR NOT public.fn_ged_pasta_colaborador(pasta_id))
        AND (tipo_documento IS DISTINCT FROM 'bureau_credito' OR public.fn_ve_tela('tela.credito'))))
    WITH CHECK (has_role(auth.uid(), 'super_admin'::app_role) OR (
            (pasta_id IS NULL OR is_rh(auth.uid()) OR NOT public.fn_ged_pasta_colaborador(pasta_id))
        AND (tipo_documento IS DISTINCT FROM 'bureau_credito' OR public.fn_ve_tela('tela.credito'))));
  CREATE POLICY ged_arquivo_restrito ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
    USING (bucket_id <> 'ged' OR public.fn_ged_arquivo_permitido(name))
    WITH CHECK (bucket_id <> 'ged' OR public.fn_ged_arquivo_permitido(name));

  RAISE NOTICE 'SEG-GED: pastas classificadas colaborador_pj=%', n_cls;
END
$mig$;