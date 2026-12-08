-- TIKTOK-JUNTA-SHOPIFY: pedido Shopify do TikTok e so espelho; TIK nao duplica SHP vivo; lista traz o nº Shopify.
-- Roda numa transacao e termina com exception de rollback (nada fica gravado).
DO $t$
DECLARE v jsonb; n int;
BEGIN
  -- extracao do TikTokOrderID
  IF fn_shopify_pedido_tiktok_order_id('CD-SP, TikTokOrderID:587670377869509889, x') IS DISTINCT FROM '587670377869509889' THEN RAISE EXCEPTION 'FALHOU: extracao com virgulas'; END IF;
  IF fn_shopify_pedido_tiktok_order_id('tiktokorderid: 123') IS DISTINCT FROM '123' THEN RAISE EXCEPTION 'FALHOU: extracao sem caixa/espaco'; END IF;
  IF fn_shopify_pedido_tiktok_order_id('CD-SP') IS NOT NULL OR fn_shopify_pedido_tiktok_order_id(NULL) IS NOT NULL THEN RAISE EXCEPTION 'FALHOU: sem tag deve ser null'; END IF;
  IF NOT fn_shopify_pedido_eh_tiktok(' TikTok_Shop ', NULL) OR NOT fn_shopify_pedido_eh_tiktok(NULL, 'TikTokOrderID:9')
     OR fn_shopify_pedido_eh_tiktok('shopify_payments', 'CD-SP') THEN RAISE EXCEPTION 'FALHOU: deteccao TikTok'; END IF;

  -- nascimento: TikTok pago nao vira pedido/fila/documento; B2C comum segue
  INSERT INTO shopify_pedidos (shopify_id, order_name, financial_status, payment_method_raw, tags, created_at_shopify, total)
  VALUES ('9999999990001', '#T9001', 'paid', 'tiktok_shop', 'TikTokOrderID:111222333', now(), 10);
  IF EXISTS (SELECT 1 FROM pedidos WHERE id_externo = 'SHP-T9001') THEN RAISE EXCEPTION 'FALHOU: TikTok nasceu SHP'; END IF;
  IF EXISTS (SELECT 1 FROM bling_pedido_fila_b2c WHERE shopify_pedido_id = '9999999990001') THEN RAISE EXCEPTION 'FALHOU: TikTok entrou na fila Bling'; END IF;
  IF EXISTS (SELECT 1 FROM documentos_venda WHERE ref_shopify_id = '9999999990001') THEN RAISE EXCEPTION 'FALHOU: TikTok gerou documento de venda'; END IF;
  v := fn_nascer_pedido_b2c('9999999990001', false);
  IF v->>'acao' <> 'ignorado' OR v->>'motivo' <> 'espelho_tiktok' THEN RAISE EXCEPTION 'FALHOU: nascer TikTok devolveu %', v; END IF;

  INSERT INTO shopify_pedidos (shopify_id, order_name, financial_status, payment_method_raw, tags, created_at_shopify, total)
  VALUES ('9999999990002', '#T9002', 'pending', 'shopify_payments', '', now(), 10);
  v := fn_nascer_pedido_b2c('9999999990002', true);
  IF v->>'acao' <> 'dry_run' THEN RAISE EXCEPTION 'FALHOU: B2C comum nao nasce (%)', v; END IF;
  IF NOT EXISTS (SELECT 1 FROM documentos_venda WHERE ref_shopify_id = '9999999990002') THEN RAISE EXCEPTION 'FALHOU: B2C comum perdeu documento de venda'; END IF;

  -- SHP vivo do TikTok (SHP-1964) continua no caminho dele
  IF fn_shopify_espelho_tiktok((SELECT shopify_id FROM shopify_pedidos WHERE order_name = '#1964')) THEN RAISE EXCEPTION 'FALHOU: SHP-1964 vivo tratado como espelho'; END IF;

  -- item 4: TIK do mesmo TikTokOrderID do SHP-1964 nao nasce
  v := fn_nascer_pedido_marketplace(jsonb_build_object('id','TESTE-TIK-1964','numero','1','numeroLoja','587670377869509889',
         'loja', jsonb_build_object('id', 206339623), 'situacao', jsonb_build_object('id', 6)), NULL, true);
  IF v->>'acao' <> 'ja_existe' OR v->>'id_externo' <> 'SHP-1964' THEN RAISE EXCEPTION 'FALHOU: TIK duplicaria SHP-1964 (%)', v; END IF;

  -- view: TIK casado mostra o nº Shopify
  SELECT count(*) INTO n FROM vw_gestao_marketplace WHERE id_externo = 'TIK-0003' AND shopify_order_name = '#1951';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: TIK-0003 sem nº Shopify #1951'; END IF;

  -- Gestão B2C: espelho TikTok sem SHP vivo fica fora; #1964 (SHP vivo) e B2C comum ficam
  IF EXISTS (SELECT 1 FROM vw_gestao_b2c WHERE order_name IN ('#1951','#1952','#1953','#1954','#1955','#1968','#T9001')) THEN RAISE EXCEPTION 'FALHOU: espelho TikTok na Gestão B2C'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vw_gestao_b2c WHERE order_name = '#1964') THEN RAISE EXCEPTION 'FALHOU: SHP-1964 sumiu da Gestão B2C'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vw_gestao_b2c WHERE order_name = '#T9002') THEN RAISE EXCEPTION 'FALHOU: B2C comum sumiu da Gestão B2C'; END IF;

  RAISE EXCEPTION 'TESTE_OK_ROLLBACK';
END $t$;
