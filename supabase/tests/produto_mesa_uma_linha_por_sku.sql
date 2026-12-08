-- Run against the database (read-only, as a role that can read the product views).
-- Fails if any product view in the Mesa chain fans out a SKU (two Bling cards with the same SKU used to
-- duplicate the row), or if a SKU with a duplicate active Bling card stops being flagged (bling_n_cards > 1).
DO $test$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT 'vw_conciliacao_sku' v, count(*) n, count(DISTINCT sku) d FROM public.vw_conciliacao_sku
    UNION ALL SELECT 'vw_produto_conciliacao', count(*), count(DISTINCT sku) FROM public.vw_produto_conciliacao
    UNION ALL SELECT 'vw_produto_conciliacao_360', count(*), count(DISTINCT sku) FROM public.vw_produto_conciliacao_360
    UNION ALL SELECT 'vw_produto_mesa_v2', count(*), count(DISTINCT sku) FROM public.vw_produto_mesa_v2
  LOOP
    IF r.n <> r.d THEN RAISE EXCEPTION '% repete SKU: % linhas para % SKUs', r.v, r.n, r.d; END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.sncf_produtos p
      JOIN public.vw_produto_conciliacao c ON c.sku = p.sku
     WHERE coalesce(c.bling_n_cards, 0) <= 1
       AND (SELECT count(*) FROM public.produtos pb WHERE pb.ativo
             AND upper(btrim(pb.codigo)) IN (upper(p.codigo_externo), upper(p.sku))) > 1)
  THEN RAISE EXCEPTION 'Card duplicado no Bling deixou de aparecer em bling_n_cards'; END IF;
END
$test$;
