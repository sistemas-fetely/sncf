-- Somente leitura: critério independente compara os conjuntos nos dois sentidos.
BEGIN;
SET LOCAL statement_timeout = '25s';
DO $test$
BEGIN
  IF EXISTS (
    WITH esperado AS (
      SELECT f.sku FROM public.vw_ml_ficha_produto f
      JOIN public.sncf_produtos p ON p.sku=f.sku AND p.ativo
      WHERE f.sku IS NOT NULL AND f.categoria_path IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.sku=f.sku AND k.ativo)
    ), diferenca AS (
      (SELECT sku FROM public.fn_ml_produtos_elegiveis(true) EXCEPT SELECT sku FROM esperado)
      UNION ALL
      (SELECT sku FROM esperado EXCEPT SELECT sku FROM public.fn_ml_produtos_elegiveis(true))
    ) SELECT 1 FROM diferenca
  ) THEN RAISE EXCEPTION 'Reset deve conter exatamente ativos com categoria fora de kits'; END IF;
  IF EXISTS (
    WITH esperado AS (
      SELECT f.sku FROM public.vw_ml_ficha_produto f
      JOIN public.sncf_produtos p ON p.sku=f.sku AND p.ativo
      WHERE f.sku IS NOT NULL AND f.categoria_path IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.sku=f.sku AND k.ativo)
      AND NOT EXISTS (SELECT 1 FROM public.bling_anuncio a WHERE a.sumiu_em IS NULL AND a.sku=f.sku)
      AND NOT EXISTS (SELECT 1 FROM public.ml_anuncio_planilha a WHERE a.sku=f.sku)
      AND NOT EXISTS (SELECT 1 FROM public.ml_ficha_planilha a WHERE a.sku=f.sku)
    ), diferenca AS (
      (SELECT sku FROM public.fn_ml_produtos_elegiveis(false) EXCEPT SELECT sku FROM esperado)
      UNION ALL
      (SELECT sku FROM esperado EXCEPT SELECT sku FROM public.fn_ml_produtos_elegiveis(false))
      UNION ALL
      (SELECT sku FROM public.vw_ml_sem_anuncio EXCEPT SELECT sku FROM esperado)
      UNION ALL
      (SELECT sku FROM esperado EXCEPT SELECT sku FROM public.vw_ml_sem_anuncio)
    ) SELECT 1 FROM diferenca
  ) THEN RAISE EXCEPTION 'Modo normal e view devem preservar o critério anterior'; END IF;
END $test$;
SELECT (SELECT count(*) FROM public.fn_ml_produtos_elegiveis(false)) AS normal,
       (SELECT count(*) FROM public.fn_ml_produtos_elegiveis(true)) AS reset;
ROLLBACK;