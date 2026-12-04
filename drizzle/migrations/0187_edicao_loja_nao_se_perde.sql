SET LOCAL lock_timeout = '3s';

-- EDICAO-LOJA-NAO-SE-PERDE (04/12/2026, decisão do Flávio — caso SHP-1744).
-- Pedido B2C editado na Shopify depois de nascer só atualizava o espelho; a Mesa SP seguia com os itens antigos.
-- Antes da NF: o pedido acompanha a loja. Depois da NF: NOTA-MANDA-NA-CARGA — não toca itens, a Mesa trava até refazer a nota.

-- 1) Itens vigentes da loja — mesma régua do nascimento (fn_nascer_pedido_b2c).
CREATE OR REPLACE FUNCTION public.fn_b2c_itens_loja(p_shopify_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce(jsonb_agg(jsonb_build_object('sku', i.sku, 'descricao', i.product_name,
           'quantidade', coalesce(i.current_quantity, i.quantity), 'valor_unitario', i.unit_price)
           ORDER BY i.line_item_id), '[]'::jsonb)
    FROM public.shopify_itens i
   WHERE i.pedido_id = p_shopify_id AND coalesce(i.current_quantity, i.quantity) > 0;
$f$;

-- 2) Diferença pedido × loja por SKU (quantidade). Espelho sem nenhuma linha = não opina
--    (janela entre o delete e o upsert do webhook).
CREATE OR REPLACE FUNCTION public.fn_b2c_diff_loja(p_pedido_ids uuid[])
RETURNS TABLE(pedido_id uuid, shopify_id text, diff jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  WITH ped AS (
    SELECT p.id, p.itens_json, sp.shopify_id
      FROM public.pedidos p
      JOIN public.shopify_pedidos sp ON sp.order_name = '#' || substr(p.id_externo, 5)
     WHERE p.id = ANY(p_pedido_ids) AND p.canal = 'B2C' AND p.recebido_via = 'shopify'
       AND p.cancelado_em IS NULL AND p.id_externo LIKE 'SHP-%'
       AND EXISTS (SELECT 1 FROM public.shopify_itens si WHERE si.pedido_id = sp.shopify_id)
  ), a AS (
    SELECT ped.id, coalesce(i->>'sku','(sem sku)') AS sku, max(i->>'descricao') AS descricao,
           sum((i->>'quantidade')::numeric) AS q
      FROM ped, jsonb_array_elements(CASE WHEN jsonb_typeof(ped.itens_json) = 'array' THEN ped.itens_json ELSE '[]'::jsonb END) i
     GROUP BY 1, 2
  ), b AS (
    SELECT ped.id, coalesce(si.sku,'(sem sku)') AS sku, max(si.product_name) AS descricao,
           sum(coalesce(si.current_quantity, si.quantity))::numeric AS q
      FROM ped JOIN public.shopify_itens si ON si.pedido_id = ped.shopify_id
     WHERE coalesce(si.current_quantity, si.quantity) > 0
     GROUP BY 1, 2
  ), d AS (
    SELECT coalesce(a.id, b.id) AS id, coalesce(a.sku, b.sku) AS sku, coalesce(b.descricao, a.descricao) AS descricao,
           coalesce(a.q, 0) AS qtd_pedido, coalesce(b.q, 0) AS qtd_loja
      FROM a FULL JOIN b ON b.id = a.id AND b.sku = a.sku
     WHERE a.q IS DISTINCT FROM b.q
  )
  SELECT ped.id, ped.shopify_id,
         jsonb_agg(jsonb_build_object('sku', d.sku, 'descricao', d.descricao,
                   'qtd_pedido', d.qtd_pedido, 'qtd_loja', d.qtd_loja) ORDER BY d.sku)
    FROM d JOIN ped ON ped.id = d.id
   GROUP BY ped.id, ped.shopify_id;
$f$;

-- 3) Mesa SP: pedidos editados na loja (para a tela) e a trava das RPCs — mesmo desenho do cancelamento.
CREATE OR REPLACE FUNCTION public.fn_mesa_sp_edicoes_loja(p_pedido_ids uuid[])
RETURNS TABLE(pedido_id uuid, nf_numero text, itens jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT d.pedido_id, p.nf_numero, d.diff
    FROM public.fn_b2c_diff_loja(p_pedido_ids) d
    JOIN public.pedidos p ON p.id = d.pedido_id;
$f$;

CREATE OR REPLACE FUNCTION public.fn_mesa_sp_trava_edicao_loja(p_pedido_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_nf text; v_n int;
BEGIN
  SELECT e.nf_numero, jsonb_array_length(e.itens) INTO v_nf, v_n
    FROM public.fn_mesa_sp_edicoes_loja(ARRAY[p_pedido_id]) e;
  IF FOUND THEN
    RAISE EXCEPTION 'Pedido editado na loja depois da NF % — % item(ns) não batem com o pedido atual. Não segue na mesa: a nota precisa ser refeita.', coalesce(v_nf,'?'), v_n
      USING ERRCODE = '22023';
  END IF;
END $f$;

-- 4) Propagação da edição da loja para o pedido SNCF.
CREATE OR REPLACE FUNCTION public.fn_b2c_propagar_edicao_loja(p_shopify_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_sp record; v_p record; v_diff jsonb; v_itens jsonb; v_tem_nf boolean;
BEGIN
  SELECT sp.shopify_id, sp.order_name, sp.total, sp.subtotal, sp.shipping_cost INTO v_sp
    FROM public.shopify_pedidos sp WHERE sp.shopify_id = p_shopify_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('acao','sem_espelho'); END IF;

  SELECT p.id, p.id_externo, p.estagio, p.nf_numero INTO v_p
    FROM public.pedidos p
   WHERE p.id_externo = 'SHP-' || replace(v_sp.order_name, '#', '')
     AND p.canal = 'B2C' AND p.recebido_via = 'shopify' AND p.cancelado_em IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('acao','sem_pedido'); END IF;

  SELECT d.diff INTO v_diff FROM public.fn_b2c_diff_loja(ARRAY[v_p.id]) d;
  IF v_diff IS NULL THEN RETURN jsonb_build_object('acao','igual','pedido',v_p.id_externo); END IF;

  v_tem_nf := EXISTS (SELECT 1 FROM public.nfs_emitidas n
                       WHERE n.pedido_venda_id = v_p.id AND n.tipo = 'saida'
                         AND coalesce(n.situacao,'') IN ('emitida','autorizada'));

  -- ANTES DA NOTA: a loja manda. O pedido acompanha a edição.
  IF NOT v_tem_nf AND v_p.estagio IN ('recebido','agendado','pre_faturamento') THEN
    v_itens := public.fn_b2c_itens_loja(p_shopify_id);
    UPDATE public.pedidos
       SET itens_json = v_itens,
           valor_bruto = coalesce(v_sp.subtotal结构的, v_sp.total),
           valor_liquido = v_sp.total,
           valor_frete = coalesce(v_sp.shipping_cost, 0)
     WHERE id = v_p.id;
    INSERT INTO public.pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (v_p.id, 'alterado',
      format('Pedido editado na loja: itens atualizados (%s SKU).', jsonb_array_length(v_diff)),
      jsonb_build_object('origem','edicao_loja','diff',v_diff), true, 'sistema', 'fn_b2c_propagar_edicao_loja');
    RETURN jsonb_build_object('acao','itens_atualizados','pedido',v_p.id_externo,'diff',v_diff);
  END IF;

  -- DEPOIS DA NOTA: NOTA-MANDA-NA-CARGA. Não toca itens; a Mesa trava (fn_mesa_sp_trava_edicao_loja)
  -- até a nota ser refeita. Um aviso por diferença, nunca repetido.
  IF v_p.estagio IN ('faturado','pre_separacao','em_separacao') THEN
    IF NOT EXISTS (SELECT 1 FROM public.pedido_eventos e
                    WHERE e.pedido_id = v_p.id AND e.tipo_evento = 'alerta_disparado'
                      AND e.metadata->>'origem' = 'edicao_loja_pos_nf' AND e.metadata->'diff' = v_diff) THEN
      INSERT INTO public.pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
      VALUES (v_p.id, 'alerta_disparado',
        format('Pedido editado na loja depois da NF %s — a nota precisa ser refeita. Itens do pedido não foram alterados.', coalesce(v_p.nf_numero,'?')),
        jsonb_build_object('origem','edicao_loja_pos_nf','nf_numero',v_p.nf_numero,'diff',v_diff), true, 'sistema', 'fn_b2c_propagar_edicao_loja');
    END IF;
    RETURN jsonb_build_object('acao','travado_pos_nf','pedido',v_p.id_externo,'nf',v_p.nf_numero,'diff',v_diff);
  END IF;

  RETURN jsonb_build_object('acao','ignorado_estagio','pedido',v_p.id_externo,'estagio',v_p.estagio);
END $f$;

-- 5) Gatilho no espelho: depois que o webhook grava os itens, propaga. O espelho NUNCA falha por
--    causa da propagação; a falha fica visível no pedido (erro_automacao).
CREATE OR REPLACE FUNCTION public.fn_trg_shopify_itens_propaga_edicao()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT n.pedido_id FROM novas n WHERE n.pedido_id IS NOT NULL LOOP
    BEGIN
      PERFORM public.fn_b2c_propagar_edicao_loja(r.pedido_id);
    EXCEPTION WHEN OTHERS THEN
      BEGIN
        INSERT INTO public.pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
        SELECT p.id, 'erro_automacao', format('Falha ao propagar edição da loja: %s', SQLERRM),
               jsonb_build_object('erro_origem','fn_trg_shopify_itens_propaga_edicao'), true
          FROM public.pedidos p JOIN public.shopify_pedidos sp ON p.id_externo = 'SHP-' || replace(sp.order_name,'#','')
         WHERE sp.shopify_id = r.pedido_id;
      EXCEPTION WHEN OTHERS THEN NULL; END;
    END;
  END LOOP;
  RETURN NULL;
END $f$;

DO $t$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_shopify_itens_propaga_edicao_ins' AND tgrelid = 'public.shopify_itens'::regclass) THEN
    CREATE TRIGGER trg_shopify_itens_propaga_edicao_ins AFTER INSERT ON public.shopify_itens
      REFERENCING NEW TABLE AS novas FOR EACH STATEMENT EXECUTE FUNCTION public.fn_trg_shopify_itens_propaga_edicao();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_shopify_itens_propaga_edicao_upd' AND tgrelid = 'public.shopify_itens'::regclass) THEN
    CREATE TRIGGER trg_shopify_itens_propaga_edicao_upd AFTER UPDATE ON public.shopify_itens
      REFERENCING NEW TABLE AS novas FOR EACH STATEMENT EXECUTE FUNCTION public.fn_trg_shopify_itens_propaga_edicao();
  END IF;
END $t$;

-- 6) Trava nas RPCs da Mesa que fazem o pedido AVANÇAR (logo depois da trava de cancelamento).
DO $m$
DECLARE r record; v_def text; v_new text; v_n int := 0;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('fn_mesa_sp_puxar_pedido','fn_mesa_sp_iniciar_conferencia','fn_mesa_sp_registrar_conferencia',
                                'fn_mesa_sp_embalar','fn_mesa_sp_documentos_ok','fn_mesa_sp_despachar','fn_mesa_sp_postar_agencia')
  LOOP
    v_def := pg_get_functiondef(r.oid);
    IF v_def ILIKE '%fn_mesa_sp_trava_edicao_loja%' THEN v_n := v_n + 1; CONTINUE; END IF;
    v_new := regexp_replace(v_def, '(perform\s+public\.fn_mesa_sp_trava_cancelamento\(p_pedido_id\);)',
                            E'\\1\n  PERFORM public.fn_mesa_sp_trava_edicao_loja(p_pedido_id);', 'i');
    IF v_new = v_def THEN RAISE EXCEPTION 'guarda nao inserida em %', r.proname; END IF;
    EXECUTE v_new;
    v_n := v_n + 1;
  END LOOP;
  IF v_n <> 7 THEN RAISE EXCEPTION 'esperava 7 RPCs da mesa, achei %', v_n; END IF;
END $m$;

-- 7) Permissões (mesma régua de fn_mesa_sp_cancelamentos).
REVOKE ALL ON FUNCTION public.fn_b2c_itens_loja(text), public.fn_b2c_diff_loja(uuid[]), public.fn_mesa_sp_edicoes_loja(uuid[]),
  public.fn_mesa_sp_trava_edicao_loja(uuid), public.fn_b2c_propagar_edicao_loja(text), public.fn_trg_shopify_itens_propaga_edicao() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mesa_sp_edicoes_loja(uuid[]), public.fn_mesa_sp_trava_edicao_loja(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_b2c_itens_loja(text), public.fn_b2c_diff_loja(uuid[]), public.fn_b2c_propagar_edicao_loja(text) TO service_role;