SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_conciliacao_divergencia_celulas(p_sistema text)
RETURNS TABLE(sku text, cod_cadastro text, nome_comercial text, fase text, colecao text, campo text, rotulo_campo text, valor_destino text, valor_sncf text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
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
  WHERE lower(p_sistema) = 'bling' AND i.status = 'pendente' AND p.ativo AND r.superficie = 'divergencias'
), sva AS (
  SELECT x.value->>'sku' AS sku, upper(btrim(x.value->>'sku')) AS sku_u,
    nullif(btrim(x.value->>'sku_loja'), '') AS sku_loja,
    lpad(regexp_replace(coalesce(x.value->>'barcode',''), '\D','','g'),13,'0') AS barcode13,
    x.value->>'barcode' AS barcode, nullif(x.value->>'price','')::numeric AS price,
    x.value->>'inventory_item_id' AS inventory_item_id, sp.vendor,
    sp.shopify_id, x.value->>'id' AS variante_id
  FROM public.shopify_produtos sp
  CROSS JOIN LATERAL jsonb_array_elements(sp.variants) x
  WHERE lower(p_sistema) = 'shopify' AND sp.status = 'active' AND NOT coalesce(sp.has_variants_that_requires_components,false)
), shopify AS (
  SELECT p.sku, p.cod_cadastro, p.nome_comercial, p.fase, p.colecao,
    c.campo, c.campo AS rotulo_campo, c.valor_destino, c.valor_sncf
  FROM public.sncf_produtos p
  JOIN public.divergencia_regra r ON r.slug = 'shopify_cadastro_difere' AND r.superficie = 'divergencias'
  LEFT JOIN LATERAL (
    SELECT s.* FROM sva s
    WHERE s.sku_u IN (upper(btrim(p.sku)), upper(btrim(p.codigo_externo)))
    ORDER BY (s.sku_u = upper(btrim(p.sku))) DESC, s.shopify_id, s.variante_id
    LIMIT 1
  ) vs ON true
  LEFT JOIN public.shopify_variante_peso pw ON pw.inventory_item_id = vs.inventory_item_id
  LEFT JOIN LATERAL (
    SELECT s.* FROM sva s WHERE s.barcode13 = p.ean
    ORDER BY s.shopify_id, s.variante_id LIMIT 1
  ) ve ON true
  CROSS JOIN LATERAL (VALUES
    ('SKU do anúncio',
      (vs.sku_loja IS NOT NULL AND upper(btrim(vs.sku_loja)) IS DISTINCT FROM upper(btrim(p.codigo_externo)))
      OR (vs.sku IS NULL AND ve.sku_loja IS NOT NULL AND upper(btrim(ve.sku_loja)) IS DISTINCT FROM upper(btrim(p.codigo_externo))),
      CASE WHEN vs.sku IS NOT NULL THEN vs.sku_loja ELSE ve.sku_loja END,
      p.codigo_externo),
    ('Preço', vs.sku IS NOT NULL AND abs(coalesce(vs.price,0) - coalesce(p.preco_site,0)) > 0.005, vs.price::text, p.preco_site::text),
    ('Código de barras', vs.sku IS NOT NULL AND vs.barcode13 IS DISTINCT FROM p.ean, nullif(vs.barcode,''), p.ean),
    ('Peso (g)', vs.sku IS NOT NULL AND pw.peso_g IS NOT NULL AND coalesce(p.peso_g,0) > 0 AND abs(pw.peso_g - p.peso_g) > 1, pw.peso_g::text, p.peso_g::text),
    ('Marca', vs.sku IS NOT NULL AND nullif(btrim(p.marca),'') IS NOT NULL AND btrim(coalesce(vs.vendor,'')) IS DISTINCT FROM btrim(p.marca) AND false, nullif(btrim(vs.vendor,''),''), btrim(p.marca))) c(campo, diverge, valor_destino, valor_sncf)
  WHERE lower(p_sistema) = 'shopify' AND p.ativo AND p.fase = 'ativo' AND p.canal_venda IS DISTINCT FROM 'b2b' AND c.diverge
)
SELECT * FROM bling UNION ALL SELECT * FROM shopify
ORDER BY cod_cadastro, sku, campo
$function$;

CREATE OR REPLACE VIEW public.vw_shopify_variante WITH (security_invoker = true) AS
SELECT
  s.shopify_id,
  s.handle,
  s.title,
  s.status,
  coalesce(s.has_variants_that_requires_components, false) AS eh_kit,
  e.value->>'id' AS variante_id,
  e.value->>'title' AS variante_titulo,
  nullif(btrim(e.value->>'sku'), '') AS sku_shopify,
  nullif(btrim(e.value->>'barcode'), '') AS barcode_shopify,
  pe.sku AS sku_por_ean,
  pe.cod_cadastro AS cod_por_ean,
  ps.sku AS sku_por_sku,
  ps.cod_cadastro AS cod_por_sku,
  pf.sku AS sku_por_sufixo,
  pf.cod_cadastro AS cod_por_sufixo
FROM public.shopify_produtos s
CROSS JOIN LATERAL jsonb_array_elements(s.variants) e(value)
LEFT JOIN public.sncf_produtos pe
  ON pe.ean = lpad(nullif(btrim(e.value->>'barcode'), ''), 13, '0')
LEFT JOIN LATERAL (
  SELECT p.sku, p.cod_cadastro
  FROM public.sncf_produtos p
  WHERE upper(p.sku) = upper(nullif(btrim(e.value->>'sku'), ''))
     OR (p.codigo_externo IS NOT NULL AND upper(p.codigo_externo) = upper(nullif(btrim(e.value->>'sku'), '')))
  ORDER BY (upper(p.sku) = upper(nullif(btrim(e.value->>'sku'), ''))) DESC, p.sku
  LIMIT 1
) ps ON true
LEFT JOIN public.sncf_produtos pf
  ON pf.cod_cadastro = substring(e.value->>'sku', '/(\d{5})$');

CREATE OR REPLACE VIEW public.vw_shopify_sem_anuncio WITH (security_invoker = true) AS
WITH sva AS (
  SELECT upper(btrim(x.value->>'sku')) AS sku_u,
    lpad(regexp_replace(coalesce(x.value->>'barcode',''), '\D','','g'),13,'0') AS barcode13
  FROM public.shopify_produtos sp
  CROSS JOIN LATERAL jsonb_array_elements(sp.variants) x
  WHERE sp.status = 'active' AND NOT coalesce(sp.has_variants_that_requires_components,false)
)
SELECT p.sku
FROM public.sncf_produtos p
WHERE p.fase = 'ativo'
  AND EXISTS (
    SELECT 1 FROM public.produto_loja pl
    WHERE pl.sku = p.sku AND pl.loja = 'site' AND pl.vende
  )
  AND EXISTS (
    SELECT 1 FROM public.divergencia_regra r
    WHERE r.slug = 'shopify_sem_anuncio' AND r.ativo
  )
  AND NOT EXISTS (
    SELECT 1 FROM sva s
    WHERE s.sku_u IN (upper(btrim(p.sku)), upper(btrim(p.codigo_externo)))
  )
  AND NOT EXISTS (SELECT 1 FROM sva s WHERE s.barcode13 = p.ean)
  AND NOT EXISTS (
    SELECT 1
    FROM public.shopify_produtos sp
    CROSS JOIN LATERAL jsonb_array_elements(sp.variants) x
    WHERE sp.status = 'draft'
      AND (
        upper(btrim(x.value->>'sku')) IN (upper(btrim(p.sku)), upper(btrim(p.codigo_externo)))
        OR lpad(regexp_replace(coalesce(x.value->>'barcode',''), '\D','','g'),13,'0') = p.ean
      )
  );

REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_conciliacao_fila;