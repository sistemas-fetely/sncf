SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '120s';
CREATE TEMP TABLE _antes ON COMMIT DROP AS SELECT shopify_id, order_name FROM public.vw_gestao_b2c;

DO $mig$
DECLARE
  g  text := '(lower(btrim(coalesce(sp.payment_method_raw,''''))) = ''tiktok_shop'' OR coalesce(sp.tags,'''') ~* ''TikTokOrderID:'')';
  reg text;
  v_old text; v_new text; v_ancora text;
BEGIN
  -- regra espelho TikTok (mesma de fn_shopify_espelho_tiktok), inline para não custar uma chamada por linha
  reg := 'NOT (' || g || ' AND NOT EXISTS (SELECT 1 FROM pedidos pz WHERE pz.id_externo = ''SHP-'' || replace(sp.order_name,''#'','''') AND pz.cancelado_em IS NULL))';

  -- 1) vw_gestao_b2c: filtra a base b
  v_old := pg_get_viewdef('public.vw_gestao_b2c'::regclass);
  v_ancora := E'LEFT JOIN nfp ON ((nfp.sid = sp.shopify_id)))\n        ), e AS (';
  IF position(v_ancora in v_old) = 0 THEN RAISE EXCEPTION 'ancora vw_gestao_b2c nao encontrada'; END IF;
  v_new := replace(v_old, v_ancora, E'LEFT JOIN nfp ON ((nfp.sid = sp.shopify_id)))\n          WHERE ' || reg || E'\n        ), e AS (');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_b2c WITH (security_invoker = true) AS ' || v_new;

  -- 2) vw_demanda_centro: pedido espelho não conta demanda
  v_old := pg_get_viewdef('public.vw_demanda_centro'::regclass);
  v_ancora := '(r.prefixo_cep || ''%''::text)))))';
  IF position(v_ancora in v_old) = 0 THEN RAISE EXCEPTION 'ancora vw_demanda_centro nao encontrada'; END IF;
  v_new := replace(v_old, v_ancora, v_ancora || E'\n          WHERE ' || reg);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_demanda_centro WITH (security_invoker = true) AS ' || v_new;

  -- 3) vw_estoque_centro: reserva de Shopify não pago ignora TikTok
  v_old := pg_get_viewdef('public.vw_estoque_centro'::regclass);
  v_ancora := 'WHERE ((sp.financial_status = ''pending''::text) AND (sp.cancelled_at IS NULL)';
  IF position(v_ancora in v_old) = 0 THEN RAISE EXCEPTION 'ancora vw_estoque_centro nao encontrada'; END IF;
  v_new := replace(v_old, v_ancora, 'WHERE (NOT ' || g || ') AND ((sp.financial_status = ''pending''::text) AND (sp.cancelled_at IS NULL)');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_estoque_centro WITH (security_invoker = true) AS ' || v_new;
END $mig$;

DO $$
DECLARE a int; d int; sai text;
BEGIN
  SELECT count(*) INTO a FROM _antes;
  SELECT count(*) INTO d FROM public.vw_gestao_b2c;
  SELECT string_agg(order_name, ',' ORDER BY order_name) INTO sai FROM _antes x
   WHERE NOT EXISTS (SELECT 1 FROM public.vw_gestao_b2c g WHERE g.shopify_id = x.shopify_id);
  IF NOT EXISTS (SELECT 1 FROM public.vw_gestao_b2c WHERE order_name = '#1964') THEN RAISE EXCEPTION 'SHP-1964 sumiu do B2C'; END IF;
  IF EXISTS (SELECT 1 FROM public.vw_gestao_b2c WHERE order_name IN ('#1951','#1952','#1953','#1954','#1955','#1968')) THEN RAISE EXCEPTION 'espelho TikTok ainda no B2C'; END IF;
  RAISE NOTICE 'GESTAO-B2C: antes=% depois=% sairam=%', a, d, sai;
END $$;