-- PERF-VARREDURA-2 (11/12/2026): consultas lentas restantes. Nenhum dado muda.
-- 1) analises_credito sem indice por pedido: fn_pedido_deve_esperar_pagamento (liberacao de expedicao,
--    gestao de pedidos, Mesa SP a chegar, portao) varria a tabela varias vezes por pedido.
CREATE INDEX IF NOT EXISTS ix_analises_credito_pedido ON public.analises_credito (pedido_id, decidido_em DESC NULLS LAST);
-- 2) sncf_produtos sem indice por codigo_externo: sync de estoque Shopify/Bling procurava produto a produto em varredura.
CREATE INDEX IF NOT EXISTS ix_sncf_produtos_codigo_externo ON public.sncf_produtos (codigo_externo);

-- 3) Trigger de endereco do espelho Shopify: no upsert de pedido JA existente o BEFORE INSERT varria
--    shopify_eventos_raw (365 MB) e o endereco achado era descartado pelo ON CONFLICT (o webhook nao
--    manda shipping_address). Pula a busca quando o pedido ja existe (o gatilho gemeo cuida desse caso).
DO $m$
DECLARE d text := pg_get_functiondef('public.fn_trg_shopify_pedido_endereco'::regproc);
  ancora text := E'  if NEW.shipping_address is not null then return NEW; end if;\n';
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  IF position('PERF-VARREDURA-2' in d) > 0 THEN RETURN; END IF;
  IF md5(d) <> '117d34b0c9c500ac3ce71374842be06e' THEN RAISE EXCEPTION 'fn_trg_shopify_pedido_endereco mudou (md5 %)', md5(d); END IF;
  IF position(ancora in d) = 0 THEN RAISE EXCEPTION 'fn_trg_shopify_pedido_endereco: ancora nao encontrada'; END IF;
  d := replace(d, ancora, ancora || E'  -- PERF-VARREDURA-2 (11/12/2026): upsert de pedido ja existente nao usa o endereco do INSERT (ON CONFLICT descarta).\n  if TG_OP = ''INSERT'' and exists (select 1 from public.shopify_pedidos x where x.shopify_id = NEW.shopify_id) then return NEW; end if;\n');
  EXECUTE d;
END $m$;

-- 4) fn_pedido_lastro_lote: como funcao SQL o parametro vira plano generico (nao aproveita p_pedido_id nulo)
--    -> 650ms em lote. Mesma consulta via RETURN QUERY EXECUTE ... USING: 167ms em lote, 13ms por pedido (era 26ms).
DO $m$
DECLARE src text;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  SELECT prosrc INTO src FROM pg_proc WHERE oid = 'public.fn_pedido_lastro_lote'::regproc;
  IF position('RETURN QUERY EXECUTE' in src) > 0 THEN RETURN; END IF;
  IF md5(src) <> '2023175d1b55c0275cdef03616c6b143' THEN RAISE EXCEPTION 'fn_pedido_lastro_lote mudou (md5 %)', md5(src); END IF;
  src := regexp_replace(replace(src, 'p_pedido_id', '$1'), ';\s*$', '');
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.fn_pedido_lastro_lote(p_pedido_id uuid DEFAULT NULL::uuid) '
    'RETURNS TABLE(pedido_id uuid, lastro jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER '
    'SET search_path TO ''public'', ''pg_catalog'' AS %L',
    E'\n-- PERF-VARREDURA-2 (11/12/2026): corpo identico ao da versao SQL, executado com o valor do parametro\n'
    || E'-- (plano sob medida em vez de generico). $1 = p_pedido_id.\nBEGIN\n  RETURN QUERY EXECUTE '
    || quote_literal(src) || E'\n  USING p_pedido_id;\nEND\n');
END $m$;