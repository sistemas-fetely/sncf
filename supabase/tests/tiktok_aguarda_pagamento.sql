-- TIKTOK-AGUARDA-PAGAMENTO: roda tudo e desfaz (RAISE no fim). Resultado na mensagem.
DO $$
DECLARE v_raw jsonb; r jsonb; v_id uuid; v_est text; v_out text := ''; v_end jsonb; v_shp text; v_sit int;
BEGIN
  SELECT f.raw INTO v_raw FROM bling_pedido_fila_mkt f JOIN pedidos p ON p.id = f.pedido_id WHERE p.id_externo = 'TIK-0011';
  v_raw := jsonb_set(v_raw, '{situacao}', '{"id":6,"valor":0}');

  -- 1) sem endereço nasce aguardando
  v_raw := jsonb_set(jsonb_set(v_raw, '{id}', '"999000001"'), '{numeroLoja}', '"TESTE-AG-1"');
  INSERT INTO bling_pedido_fila_mkt (bling_pedido_id, numero_loja, loja_bling_id, marketplace_codigo, status) SELECT v_raw->>'id', v_raw->>'numeroLoja', (v_raw->'loja'->>'id')::bigint, b.marketplace_codigo, 'processando' FROM marketplace_loja_bling b WHERE b.loja_bling_id = (v_raw->'loja'->>'id')::bigint;
  r := fn_nascer_pedido_marketplace(v_raw, NULL, false); v_id := (r->>'pedido_id')::uuid;
  SELECT estagio INTO v_est FROM pedidos WHERE id = v_id;
  IF v_est <> 'aguardando_pagamento_marketplace' THEN RAISE EXCEPTION 'T1 falhou: %', v_est; END IF;
  v_out := v_out || 'T1 ok;';
  -- 1b) re-leitura ainda sem endereço e sem espelho segue aguardando
  r := fn_marketplace_tik_aguardando_reler(v_id, v_raw);
  IF r->>'acao' <> 'segue_aguardando' THEN RAISE EXCEPTION 'T1b falhou: %', r; END IF;
  -- 2) endereço chega pelo Bling → libera para pre_faturamento
  r := fn_marketplace_tik_aguardando_reler(v_id, jsonb_set(v_raw, '{transporte,etiqueta}',
        '{"nome":"Teste","endereco":"Rua A","numero":"10","bairro":"Centro","municipio":"São Paulo","uf":"SP","cep":"01001000"}'));
  SELECT estagio, endereco_entrega INTO v_est, v_end FROM pedidos WHERE id = v_id;
  IF r->>'fonte_endereco' <> 'bling' OR v_est <> 'pre_faturamento' OR v_end->>'cep' <> '01001000' THEN RAISE EXCEPTION 'T2 falhou: % %', r, v_est; END IF;
  v_out := v_out || 'T2 ok;';

  -- 3) endereço chega pelo espelho Shopify pago
  SELECT fn_shopify_pedido_tiktok_order_id(tags) INTO v_shp FROM shopify_pedidos WHERE financial_status='paid' AND tags ILIKE '%TikTokOrderID%' AND coalesce(shipping_zip,'')<>'' ORDER BY created_at DESC LIMIT 1;
  v_raw := jsonb_set(jsonb_set(v_raw, '{id}', '"999000002"'), '{numeroLoja}', to_jsonb(v_shp || '-X'));
  INSERT INTO bling_pedido_fila_mkt (bling_pedido_id, numero_loja, loja_bling_id, marketplace_codigo, status) SELECT v_raw->>'id', v_raw->>'numeroLoja', (v_raw->'loja'->>'id')::bigint, b.marketplace_codigo, 'processando' FROM marketplace_loja_bling b WHERE b.loja_bling_id = (v_raw->'loja'->>'id')::bigint;
  r := fn_nascer_pedido_marketplace(v_raw, NULL, false); v_id := (r->>'pedido_id')::uuid;
  UPDATE bling_pedido_fila_mkt SET numero_loja = v_shp WHERE pedido_id = v_id; -- aponta ao espelho real
  r := fn_marketplace_tik_aguardando_reler(v_id, jsonb_set(v_raw, '{numeroLoja}', to_jsonb(v_shp)));
  SELECT estagio, endereco_entrega INTO v_est, v_end FROM pedidos WHERE id = v_id;
  IF r->>'fonte_endereco' <> 'shopify_espelho' OR v_est <> 'pre_faturamento' OR coalesce(v_end->>'cep','') = '' THEN RAISE EXCEPTION 'T3 falhou: % %', r, v_est; END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v_id AND metadata->>'fonte_endereco' = 'shopify_espelho') THEN RAISE EXCEPTION 'T3 sem evento'; END IF;
  v_out := v_out || 'T3 ok;';

  -- 4) cancelado no Bling enquanto aguarda → cancela
  v_raw := jsonb_set(jsonb_set(v_raw, '{id}', '"999000003"'), '{numeroLoja}', '"TESTE-AG-3"');
  INSERT INTO bling_pedido_fila_mkt (bling_pedido_id, numero_loja, loja_bling_id, marketplace_codigo, status) SELECT v_raw->>'id', v_raw->>'numeroLoja', (v_raw->'loja'->>'id')::bigint, b.marketplace_codigo, 'processando' FROM marketplace_loja_bling b WHERE b.loja_bling_id = (v_raw->'loja'->>'id')::bigint;
  r := fn_nascer_pedido_marketplace(v_raw, NULL, false); v_id := (r->>'pedido_id')::uuid;
  r := fn_marketplace_tik_aguardando_reler(v_id, jsonb_set(v_raw, '{situacao}', '{"id":12,"valor":0}'));
  SELECT estagio INTO v_est FROM pedidos WHERE id = v_id;
  IF r->>'acao' <> 'cancelado' OR v_est <> 'cancelado' THEN RAISE EXCEPTION 'T4 falhou: % %', r, v_est; END IF;
  v_out := v_out || 'T4 ok;';

  -- 5) com endereço nasce normal
  v_raw := jsonb_set(jsonb_set(jsonb_set(v_raw, '{id}', '"999000004"'), '{numeroLoja}', '"TESTE-AG-4"'), '{transporte,etiqueta}',
        '{"nome":"Teste","endereco":"Rua A","numero":"10","municipio":"São Paulo","uf":"SP","cep":"01001000"}');
  INSERT INTO bling_pedido_fila_mkt (bling_pedido_id, numero_loja, loja_bling_id, marketplace_codigo, status) SELECT v_raw->>'id', v_raw->>'numeroLoja', (v_raw->'loja'->>'id')::bigint, b.marketplace_codigo, 'processando' FROM marketplace_loja_bling b WHERE b.loja_bling_id = (v_raw->'loja'->>'id')::bigint;
  r := fn_nascer_pedido_marketplace(v_raw, NULL, false);
  SELECT estagio INTO v_est FROM pedidos WHERE id = (r->>'pedido_id')::uuid;
  IF v_est <> 'pre_faturamento' THEN RAISE EXCEPTION 'T5 falhou: %', v_est; END IF;
  v_out := v_out || 'T5 ok;';

  -- 6) ML/Shopee sem endereço continuam nascendo normais (regra só do TIK)
  SELECT f.raw INTO v_raw FROM bling_pedido_fila_mkt f WHERE f.marketplace_codigo = 'ML' AND f.raw IS NOT NULL ORDER BY f.processado_em DESC NULLS LAST LIMIT 1;
  IF v_raw IS NOT NULL THEN
    v_raw := jsonb_set(jsonb_set(jsonb_set(v_raw, '{id}', '"999000005"'), '{numeroLoja}', '"TESTE-AG-5"'), '{transporte,etiqueta}', '{"numero":"S/N"}');
    v_raw := jsonb_set(v_raw, '{situacao}', '{"id":6,"valor":0}');
    INSERT INTO bling_pedido_fila_mkt (bling_pedido_id, numero_loja, loja_bling_id, marketplace_codigo, status) SELECT v_raw->>'id', v_raw->>'numeroLoja', (v_raw->'loja'->>'id')::bigint, b.marketplace_codigo, 'processando' FROM marketplace_loja_bling b WHERE b.loja_bling_id = (v_raw->'loja'->>'id')::bigint;
  r := fn_nascer_pedido_marketplace(v_raw, NULL, false);
    SELECT estagio INTO v_est FROM pedidos WHERE id = (r->>'pedido_id')::uuid;
    IF v_est <> 'pre_faturamento' THEN RAISE EXCEPTION 'T6 ML falhou: % %', r, v_est; END IF;
    v_out := v_out || 'T6 ML ok;';
  END IF;

  RAISE EXCEPTION 'ROLLBACK_OK %', v_out;
END $$;
