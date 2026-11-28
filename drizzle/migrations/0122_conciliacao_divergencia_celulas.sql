SET LOCAL lock_timeout = '3s';
-- Divergências por célula (28/11/2026): fonte estruturada, nunca parse do texto da fila.
-- Shopify: mesmos joins/tolerâncias do ramo11 de vw_conciliacao_fila_todas.
-- Marca permanece desligada nessa regra (AND false), como na fonte atual.
CREATE OR REPLACE FUNCTION public.fn_conciliacao_divergencia_celulas(p_sistema text)
RETURNS TABLE (sku text, cod_cadastro text, nome_comercial text, fase text, colecao text, campo text, rotulo_campo text, valor_destino text, valor_sncf text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $function$
WITH ultima AS (
  SELECT e.id FROM public.bling_produto_sync_execucao e
  WHERE e.status IN ('comparado','concluido','aplicando')
  ORDER BY e.criado_em DESC, e.id DESC LIMIT 1
), bling AS (
  SELECT i.sku, p.cod_cadastro, p.nome_comercial, p.fase, p.colecao,
    i.campo, i.campo AS rotulo_campo, i.valor_bling #>> '{}' AS valor_destino, i.valor_sncf #>> '{}' AS valor_sncf
  FROM public.bling_produto_sync_item i
  JOIN ultima u ON u.id = i.execucao_id
  JOIN public.sncf_produtos p ON p.sku = i.sku
  JOIN public.divergencia_regra r ON r.slug = CASE WHEN i.campo IN ('pesoBruto','pesoLiquido','altura','largura','profundidade','unidadeMedida') THEN 'bling_medidas_diferem' ELSE 'bling_cadastro_difere' END
  WHERE lower(p_sistema) = 'bling' AND i.status = 'pendente' AND p.ativo AND p.fase = 'ativo' AND r.superficie = 'divergencias'
), sva AS (
  SELECT x.value->>'sku' AS sku, upper(btrim(x.value->>'sku')) AS sku_u,
    lpad(regexp_replace(coalesce(x.value->>'barcode',''), '\D','','g'),13,'0') AS barcode13,
    x.value->>'barcode' AS barcode, nullif(x.value->>'price','')::numeric AS price,
    x.value->>'inventory_item_id' AS inventory_item_id, sp.vendor
  FROM public.shopify_produtos sp
  CROSS JOIN LATERAL jsonb_array_elements(sp.variants) x
  WHERE lower(p_sistema) = 'shopify' AND sp.status = 'active' AND NOT coalesce(sp.has_variants_that_requires_components,false)
), shopify AS (
  SELECT p.sku, p.cod_cadastro, p.nome_comercial, p.fase, p.colecao,
    c.campo, c.campo AS rotulo_campo, c.valor_destino, c.valor_sncf
  FROM public.sncf_produtos p
  JOIN public.divergencia_regra r ON r.slug = 'shopify_cadastro_difere' AND r.superficie = 'divergencias'
  LEFT JOIN LATERAL (SELECT s.* FROM sva s WHERE s.sku_u = upper(btrim(p.codigo_externo)) LIMIT 1) vs ON true
  LEFT JOIN public.shopify_variante_peso pw ON pw.inventory_item_id = vs.inventory_item_id
  LEFT JOIN LATERAL (SELECT s.* FROM sva s WHERE s.barcode13 = p.ean LIMIT 1) ve ON true
  CROSS JOIN LATERAL (VALUES
    ('SKU do anúncio', vs.sku IS NULL AND ve.sku IS NOT NULL, ve.sku, p.codigo_externo),
    ('Preço', vs.sku IS NOT NULL AND abs(coalesce(vs.price,0) - coalesce(p.preco_site,0)) > 0.005, vs.price::text, p.preco_site::text),
    ('Código de barras', vs.sku IS NOT NULL AND vs.barcode13 IS DISTINCT FROM p.ean, nullif(vs.barcode,''), p.ean),
    ('Peso (g)', vs.sku IS NOT NULL AND pw.peso_g IS NOT NULL AND coalesce(p.peso_g,0) > 0 AND abs(pw.peso_g - p.peso_g) > 1, pw.peso_g::text, p.peso_g::text),
    ('Marca', vs.sku IS NOT NULL AND nullif(btrim(p.marca),'') IS NOT NULL AND btrim(coalesce(vs.vendor,'')) IS DISTINCT FROM btrim(p.marca) AND false, nullif(btrim(vs.vendor),''), btrim(p.marca))) c(campo, diverge, valor_destino, valor_sncf)
  WHERE lower(p_sistema) = 'shopify' AND p.ativo AND p.fase = 'ativo' AND p.canal_venda IS DISTINCT FROM 'b2b' AND c.diverge
)
SELECT * FROM bling UNION ALL SELECT * FROM shopify
ORDER BY cod_cadastro, sku, campo
$function$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_divergencia_celulas(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_divergencia_celulas(text) TO authenticated, service_role;