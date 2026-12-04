SET LOCAL lock_timeout = '3s';
DO $m$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY array['backup_fn_xpm_payload_numero_20261126','backup_apagar_02241_20261127','backup_adiant_ped2375_20261126','backup_fn_retirada_b2c_20261127','backup_cest_20261127','backup_ped2176_titulos_20261126','backup_fn_baixa_origem_20261126','backup_estorno_ml_535_20261126','backup_cartorio_inner_20261127','backup_revisoes_dedup_20261126','backup_fn_trg_baixa_estoque_nf_20261126','backup_mov_portao_carimbo_20261126','_cat_pdf_perm','produto_subcolecao_dim','portao_candidato_sombra','produto_familia_dim'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
  FOREACH t IN ARRAY array['bonificacao_instrumento_dim','captura_cartao','termo_restrito'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS "leitura_autenticados" ON public.%I', t);
    EXECUTE format('CREATE POLICY "leitura_autenticados" ON public.%I FOR SELECT TO authenticated USING (true)', t);
  END LOOP;
END $m$;
REVOKE EXECUTE ON FUNCTION public.fn_fila_execucoes(text,date,date) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fix_lancamentos_origem_constraint() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_catalogo_dim_inativar_se_vazio_sncf(text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_extracao_aplicar(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_dim_resolver(text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_catalogo_dim_renomear_sncf(text,text,text,text[],jsonb,boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.atualizar_qualidade_painel() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_fila_vazao(text,date,date) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_auditoria_custo_estimado(text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_converter_initplan(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fila_execucoes(text,date,date), public.fix_lancamentos_origem_constraint(), public.fn_catalogo_dim_inativar_se_vazio_sncf(text,text,jsonb), public.fn_extracao_aplicar(uuid), public.fn_dim_resolver(text,text,jsonb), public.fn_catalogo_dim_renomear_sncf(text,text,text,text[],jsonb,boolean), public.atualizar_qualidade_painel(), public.fn_fila_vazao(text,date,date), public.fn_auditoria_custo_estimado(text), public.fn_converter_initplan(integer) TO service_role;