SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_ml_produtos_elegiveis(p_reset boolean DEFAULT false)
RETURNS TABLE(id text, sku text, cod_cadastro text, nome_comercial text, preco_varejo numeric, exige_acao_nossa boolean, desde timestamptz, categoria_path text, valores jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
SELECT f.sku, f.sku, f.cod_cadastro, p.nome_comercial, p.preco_varejo, true, p.atualizado_em, f.categoria_path, f.valores
FROM public.vw_ml_ficha_produto f
JOIN public.sncf_produtos p ON p.sku=f.sku AND p.ativo
WHERE f.sku IS NOT NULL AND f.categoria_path IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.sku=f.sku AND k.ativo)
AND CASE WHEN p_reset THEN true ELSE
  NOT EXISTS (SELECT 1 FROM public.bling_anuncio a WHERE a.sumiu_em IS NULL AND a.sku=f.sku)
  AND NOT EXISTS (SELECT 1 FROM public.ml_anuncio_planilha a WHERE a.sku=f.sku)
  AND NOT EXISTS (SELECT 1 FROM public.ml_ficha_planilha a WHERE a.sku=f.sku)
END;
$$;
REVOKE ALL ON FUNCTION public.fn_ml_produtos_elegiveis(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ml_produtos_elegiveis(boolean) TO authenticated, service_role;
CREATE OR REPLACE VIEW public.vw_ml_sem_anuncio WITH (security_invoker=true) AS SELECT * FROM public.fn_ml_produtos_elegiveis(false);
GRANT SELECT ON public.vw_ml_sem_anuncio TO authenticated, service_role;
COMMENT ON FUNCTION public.fn_ml_produtos_elegiveis(boolean) IS 'Critério único ML: reset ignora espelhos; false preserva a lista normal. Invoker preserva RLS.';