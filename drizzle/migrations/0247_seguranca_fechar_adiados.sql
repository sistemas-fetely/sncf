DO $mig$
DECLARE
  s text := 'servico.somente';
  n_esc int; n_bkt int; p record;
BEGIN
  PERFORM set_config('lock_timeout', '15s', true);

  CREATE TABLE public.backup_politicas_seg_adiados_20261208 AS
    SELECT now() AS feito_em, schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
      FROM pg_policies
     WHERE (schemaname = 'public' AND tablename IN ('wns_linhas','wns_pedidos','shopify_pedidos'))
        OR (schemaname = 'storage' AND tablename = 'objects' AND (coalesce(qual,'') || coalesce(with_check,'')) ~ '''(contratos|documentos)''');
  ALTER TABLE public.backup_politicas_seg_adiados_20261208 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.backup_politicas_seg_adiados_20261208 FROM anon, authenticated;

  UPDATE public.seguranca_mapa_proposta SET decisao_flavio = 'fechado', revisado_em = now()
   WHERE (area = 'pagamentos_financeiro' AND recomendacao = 'so_servico' AND NOT (tipo = 'tabela' AND acao = 'ler'))
      OR (area = 'dados_pessoais' AND recomendacao = 'saida_b'
          AND (objeto IN ('wns_pedidos','wns_linhas','contratos','documentos','fn_wns_consolidar','fn_wns_vincular_pedidos','fn_wns_limpar_zumbis','fn_wns_truncar_linhas')
               OR (objeto = 'shopify_pedidos' AND acao IN ('criar','editar'))));

  INSERT INTO public.escrita_tabela_tela (tabela, tela_slug, acao)
  SELECT DISTINCT objeto, s, acao FROM public.seguranca_mapa_proposta
   WHERE area = 'pagamentos_financeiro' AND tipo = 'tabela' AND recomendacao = 'so_servico' AND acao IN ('criar','editar','apagar')
  UNION
  SELECT 'shopify_pedidos', s, v FROM unnest(ARRAY['criar','editar']) v
  UNION
  SELECT 'wns_pedidos', s, v FROM unnest(ARRAY['criar','editar','apagar']) v
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n_esc = ROW_COUNT;

  INSERT INTO public.storage_bucket_tela (bucket, tela_slug, acao)
  SELECT DISTINCT objeto, s, acao FROM public.seguranca_mapa_proposta
   WHERE area = 'pagamentos_financeiro' AND tipo = 'bucket' AND recomendacao = 'so_servico'
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n_bkt = ROW_COUNT;

  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'wns_linhas'
             AND coalesce(qual,'true') = 'true' AND coalesce(with_check,'true') = 'true' LOOP
    EXECUTE format('DROP POLICY %I ON public.wns_linhas', p.policyname);
  END LOOP;
  CREATE POLICY wns_linhas_seg_ler ON public.wns_linhas FOR SELECT TO authenticated USING ((SELECT public.pode_ler_tabela('wns_linhas')));
  CREATE POLICY wns_linhas_seg_super ON public.wns_linhas FOR ALL TO authenticated
    USING (has_role(auth.uid(), 'super_admin'::app_role)) WITH CHECK (has_role(auth.uid(), 'super_admin'::app_role));

  REVOKE EXECUTE ON FUNCTION public.fn_wns_consolidar FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.fn_wns_vincular_pedidos FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.fn_wns_limpar_zumbis FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.fn_wns_truncar_linhas FROM PUBLIC, anon, authenticated;

  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
             AND (coalesce(qual,'') || coalesce(with_check,'')) ~ '''(contratos|documentos)'''
             AND (coalesce(qual,'') || coalesce(with_check,'')) !~ '(has_role|user_roles|pode_|usuario_tem_acao|auth\.uid|owner)' LOOP
    EXECUTE format('DROP POLICY %I ON storage.objects', p.policyname);
  END LOOP;
  CREATE POLICY contratos_documentos_super_admin ON storage.objects FOR ALL TO authenticated
    USING (bucket_id IN ('contratos','documentos') AND has_role(auth.uid(), 'super_admin'::app_role))
    WITH CHECK (bucket_id IN ('contratos','documentos') AND has_role(auth.uid(), 'super_admin'::app_role));

  RAISE NOTICE 'SEG-ADIADOS: escrita fechada=% pastas fechadas=%', n_esc, n_bkt;
END
$mig$;