-- Tudo é desfeito no ROLLBACK.
BEGIN;
DO $test$
DECLARE v_sku text; v_kit text; r jsonb; v_t0 timestamptz := clock_timestamp();
BEGIN
  SELECT sku INTO v_sku FROM sncf_produtos WHERE sku IS NOT NULL AND upper(sku) <> upper(coalesce(codigo_externo,'')) LIMIT 1;
  INSERT INTO produto_kit (sku, nome, ativo) VALUES ('KIT-TESTE-' || gen_random_uuid(), 'Kit teste', true) RETURNING sku INTO v_kit;
  INSERT INTO produtos (codigo, bling_id, nome, ativo) VALUES
    (v_sku, 'teste-sku-' || gen_random_uuid(), 'Card SKU interno teste', true),
    ('FER001', 'teste-exc-' || gen_random_uuid(), 'Card exceção teste', true),
    (v_kit, 'teste-kit-' || gen_random_uuid(), 'Card kit teste', true);
  r := fn_bling_card_fora_codigo_alertar(v_t0 - interval '1 second');
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'novos') e WHERE e->>'codigo' = v_sku AND e->>'classe' = 'duplicado_sku_interno')
    THEN RAISE EXCEPTION 'Card com SKU interno não gerou alerta: %', r; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'novos') e WHERE e->>'codigo' IN ('FER001', v_kit))
    THEN RAISE EXCEPTION 'Exceção ou kit entrou no alerta: %', r; END IF;
  IF (r->>'notificados')::int < 1 THEN RAISE EXCEPTION 'Nenhum aviso registrado: %', r; END IF;
  IF (SELECT classe FROM vw_bling_card_fora_do_codigo WHERE codigo = v_kit LIMIT 1) <> 'kit' THEN RAISE EXCEPTION 'Kit mal classificado'; END IF;
  r := fn_bling_card_fora_codigo_alertar(clock_timestamp() + interval '1 hour');
  IF jsonb_array_length(r->'novos') <> 0 OR (r->>'notificados')::int <> 0 THEN RAISE EXCEPTION 'Sem novidade gerou alerta: %', r; END IF;
  RAISE NOTICE 'OK bling_card_fora_do_codigo_alerta';
END $test$;
ROLLBACK;
