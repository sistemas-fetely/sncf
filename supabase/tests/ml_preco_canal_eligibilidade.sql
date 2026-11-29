-- Ajustes ML-PLANILHA de 29/11/2026. As alterações do anúncio são apenas de teste e desfeitas no ROLLBACK.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';

DO $test$
DECLARE n integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.vw_preco_canal
    WHERE sku = 'VNRSL.FG.5.1'
      AND canais @> '{"ml_classico":10.59,"ml_premium":11.09}'::jsonb
      AND canais_base @> '{"ml_classico":"site","ml_premium":"site"}'::jsonb
  ) THEN
    RAISE EXCEPTION '01001: esperava ML Clássico 10,59 e Premium 11,09 pela base site';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.vw_preco_canal
    WHERE sku = 'CL-JP-PLT-28-GRE/02162'
      AND canais @> '{"ml_classico":42.69,"ml_premium":44.69}'::jsonb
      AND canais_base @> '{"ml_classico":"varejo_reserva","ml_premium":"varejo_reserva"}'::jsonb
  ) THEN
    RAISE EXCEPTION 'Reserva: esperava 42,69 e 44,69 pela base varejo';
  END IF;

  WITH esperado AS (
    SELECT f.sku
    FROM public.vw_ml_ficha_produto f
    WHERE f.categoria_path IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.bling_anuncio a WHERE a.sumiu_em IS NULL AND a.sku = f.sku)
      AND NOT EXISTS (SELECT 1 FROM public.ml_anuncio_planilha a WHERE a.sku = f.sku)
      AND NOT EXISTS (SELECT 1 FROM public.ml_ficha_planilha a WHERE a.sku = f.sku)
      AND NOT EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.sku = f.sku AND k.ativo)
  ), diferenca AS (
    (SELECT sku FROM public.vw_ml_sem_anuncio EXCEPT SELECT sku FROM esperado)
    UNION ALL
    (SELECT sku FROM esperado EXCEPT SELECT sku FROM public.vw_ml_sem_anuncio)
  )
  SELECT count(*) INTO n FROM diferenca;
  IF n <> 0 THEN RAISE EXCEPTION 'Lista e critério do gerador divergem em % SKUs', n; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.vw_ml_sem_anuncio v
    WHERE NOT EXISTS (SELECT 1 FROM public.produto_loja pl WHERE pl.sku = v.sku AND pl.loja = 'ml' AND pl.vende)
  ) THEN
    RAISE EXCEPTION 'A lista ainda depende da flag vende do cadastro por loja';
  END IF;
END $test$;

-- Um anúncio no preço calculado pelo canal não pode ser contado como fora da faixa.
UPDATE public.bling_anuncio SET preco = 10.59 WHERE anuncio_loja_id = 'MLB8073133642';
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vw_preco_canal WHERE sku = 'VNRSL.FG.5.1' AND ml_anuncios_fora_faixa = 0) THEN
    RAISE EXCEPTION 'Preço Clássico 10,59 foi marcado fora da faixa';
  END IF;
END $test$;

UPDATE public.bling_anuncio SET preco = 11.09 WHERE anuncio_loja_id = 'MLB8073133642';
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vw_preco_canal WHERE sku = 'VNRSL.FG.5.1' AND ml_anuncios_fora_faixa = 0) THEN
    RAISE EXCEPTION 'Preço Premium 11,09 foi marcado fora da faixa';
  END IF;
END $test$;

UPDATE public.bling_anuncio SET preco = 9.90 WHERE anuncio_loja_id = 'MLB8073133642';
DO $test$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vw_preco_canal WHERE sku = 'VNRSL.FG.5.1' AND ml_anuncios_fora_faixa = 1) THEN
    RAISE EXCEPTION 'Preço 9,90 deveria estar fora das duas faixas';
  END IF;
END $test$;

ROLLBACK;
