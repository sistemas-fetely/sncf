-- Somente leitura: regras de "falta captar" e nome composto em vw_kit_shopify_situacao.
BEGIN;
SET LOCAL statement_timeout = '25s';
DO $test$
BEGIN
  -- 1) Kit não captado só aparece se ativo no Shopify.
  IF EXISTS (SELECT 1 FROM public.vw_kit_shopify_situacao WHERE sku IS NULL AND ativo IS NOT TRUE)
  THEN RAISE EXCEPTION 'Kit inativo no Shopify e não captado não pode aparecer como falta captar'; END IF;
  -- Kit captado continua visível mesmo inativo no site (célula ativo divergente).
  IF EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.shopify_variant_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM public.shopify_kit_componente c WHERE c.kit_variant_id = k.shopify_variant_id::text)
             AND NOT EXISTS (SELECT 1 FROM public.vw_kit_shopify_situacao v WHERE v.sku = k.sku))
  THEN RAISE EXCEPTION 'Kit já captado sumiu da view'; END IF;
  -- 2) Produto com várias variantes de kit compara "produto — variante": Piacera 23/30 sem divergência de nome.
  IF EXISTS (SELECT 1 FROM public.vw_kit_shopify_situacao WHERE sku IN ('KITMP.PI.FETELY.23','KITMP.PI.FETELY.30')
             AND celulas @> '[{"campo":"nome"}]')
  THEN RAISE EXCEPTION 'Nome composto produto — variante deveria bater no Piacera 23/30'; END IF;
  IF (SELECT count(*) FROM public.vw_kit_shopify_situacao WHERE sku IN ('KITMP.PI.FETELY.23','KITMP.PI.FETELY.30')) <> 2
  THEN RAISE EXCEPTION 'Piacera 23/30 deveriam estar na view'; END IF;
END $test$;
ROLLBACK;
