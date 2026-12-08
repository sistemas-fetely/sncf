SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_conciliacao_sku WITH (security_invoker = true) AS
WITH sh AS (
         SELECT btrim((v.value ->> 'sku'::text)) AS sku,
            count(*) AS variantes,
            min(((v.value ->> 'price'::text))::numeric) AS preco_shopify,
            min(NULLIF(btrim((v.value ->> 'barcode'::text)), ''::text)) AS barcode_shopify,
            bool_or((s_1.status = 'ACTIVE'::text)) AS ativo_shopify,
            count(DISTINCT (v.value ->> 'inventory_item_id'::text)) AS inventory_items,
            min(s_1.handle) AS handle,
            bool_or(((v.value ->> 'inventory_item_id'::text) IS NULL)) AS sem_inventory_item
           FROM shopify_catalogo_stage s_1,
            LATERAL jsonb_array_elements(s_1.variants) v(value)
          WHERE ((NULLIF(btrim((v.value ->> 'sku'::text)), ''::text) IS NOT NULL) AND (EXISTS ( SELECT 1
                   FROM shopify_produtos vivo
                  WHERE ((vivo.shopify_id = s_1.shopify_id) AND (vivo.status IS DISTINCT FROM 'deleted'::text)))))
          GROUP BY (btrim((v.value ->> 'sku'::text)))
        ), bl0 AS (
         SELECT COALESCE(( SELECT sp.sku FROM sncf_produtos sp
                  WHERE (upper(sp.codigo_externo) = upper(btrim(produtos.codigo))) LIMIT 1), produtos.codigo) AS sku,
            produtos.bling_id::text AS bling_id, produtos.codigo, produtos.nome,
            NULLIF(btrim(produtos.gtin), ''::text) AS gtin,
            NULLIF(btrim(produtos.ncm), ''::text) AS ncm,
            NULLIF(btrim(produtos.marca), ''::text) AS marca,
            produtos.preco_venda, produtos.updated_at
           FROM produtos
          WHERE produtos.ativo
        ), bl AS (
         SELECT DISTINCT ON (b0.sku) b0.sku, b0.nome, b0.gtin, b0.ncm, b0.marca, b0.preco_venda
           FROM bl0 b0
             LEFT JOIN sncf_produtos fp ON fp.sku = b0.sku
             LEFT JOIN bling_card_canonico k ON upper(k.sku) = upper(fp.codigo_externo)
          ORDER BY b0.sku, (b0.bling_id = k.bling_id) DESC NULLS LAST,
                   (upper(btrim(b0.codigo)) = upper(fp.codigo_externo)) DESC NULLS LAST,
                   b0.updated_at DESC NULLS LAST, b0.bling_id
        ), u AS (
         SELECT sncf_produtos.sku
           FROM sncf_produtos
        UNION
         SELECT bl.sku
           FROM bl
        UNION
         SELECT sh.sku
           FROM sh
        )
 SELECT u.sku,
    COALESCE(f.nome_comercial, b.nome, s.handle) AS nome,
    f.linha,
    f.colecao,
    f.grupo,
    (f.sku IS NOT NULL) AS na_matriz,
    COALESCE(f.ativo, false) AS matriz_ativo,
    (b.sku IS NOT NULL) AS no_bling,
    (s.sku IS NOT NULL) AS no_shopify,
    s.ativo_shopify,
    s.variantes AS variantes_shopify,
    s.inventory_items,
    s.handle,
        CASE
            WHEN ((f.sku IS NULL) AND (s.sku IS NOT NULL)) THEN 'shopify_sem_matriz'::text
            WHEN ((f.sku IS NULL) AND (b.sku IS NOT NULL)) THEN 'bling_sem_matriz'::text
            WHEN (f.ativo AND (s.sku IS NULL)) THEN 'nao_encontrado_no_shopify'::text
            WHEN (f.ativo AND (b.sku IS NULL)) THEN 'nao_encontrado_no_bling'::text
            WHEN ((NOT COALESCE(f.ativo, false)) AND ((b.sku IS NOT NULL) OR s.ativo_shopify)) THEN 'inativo_na_matriz_ativo_no_destino'::text
            ELSE 'presente_nos_tres'::text
        END AS situacao,
    NULLIF(btrim(f.ean), ''::text) AS matriz_ean,
    b.gtin AS bling_gtin,
    NULLIF(btrim(f.ncm), ''::text) AS matriz_ncm,
    b.ncm AS bling_ncm,
    NULLIF(btrim(f.marca), ''::text) AS matriz_marca,
    b.marca AS bling_marca,
    f.preco_varejo AS matriz_preco,
    b.preco_venda AS bling_preco,
    s.preco_shopify,
    s.barcode_shopify,
    ((b.sku IS NOT NULL) AND (NULLIF(btrim(f.ean), ''::text) IS NOT NULL) AND (b.gtin IS NOT NULL) AND (NULLIF(btrim(f.ean), ''::text) <> b.gtin)) AS dif_ean_bling,
    ((b.sku IS NOT NULL) AND (NULLIF(btrim(f.ncm), ''::text) IS NOT NULL) AND (b.ncm IS NOT NULL) AND (NULLIF(btrim(f.ncm), ''::text) <> b.ncm)) AS dif_ncm_bling,
    ((b.sku IS NOT NULL) AND (NULLIF(btrim(f.marca), ''::text) IS NOT NULL) AND (b.marca IS NOT NULL) AND (NULLIF(btrim(f.marca), ''::text) <> b.marca)) AS dif_marca_bling,
    ((b.sku IS NOT NULL) AND (f.preco_varejo IS NOT NULL) AND (b.preco_venda IS NOT NULL) AND (f.preco_varejo <> b.preco_venda)) AS dif_preco_bling,
    ((b.sku IS NOT NULL) AND (b.gtin IS NULL) AND (NULLIF(btrim(f.ean), ''::text) IS NOT NULL)) AS ean_ausente_no_bling,
    ((b.sku IS NOT NULL) AND (b.ncm IS NULL) AND (NULLIF(btrim(f.ncm), ''::text) IS NOT NULL)) AS ncm_ausente_no_bling,
    ((b.sku IS NOT NULL) AND (b.marca IS NULL) AND (NULLIF(btrim(f.marca), ''::text) IS NOT NULL)) AS marca_ausente_no_bling,
    ((s.sku IS NOT NULL) AND (f.preco_varejo IS NOT NULL) AND (s.preco_shopify IS NOT NULL) AND (f.preco_varejo <> s.preco_shopify)) AS dif_preco_shopify,
    ((s.sku IS NOT NULL) AND (NULLIF(btrim(f.ean), ''::text) IS NOT NULL) AND (s.barcode_shopify IS NOT NULL) AND (NULLIF(btrim(f.ean), ''::text) <> s.barcode_shopify)) AS dif_barcode_shopify,
    ((s.sku IS NOT NULL) AND (s.barcode_shopify IS NULL) AND (NULLIF(btrim(f.ean), ''::text) IS NOT NULL)) AS barcode_ausente_no_shopify,
    s.sem_inventory_item
   FROM (((u
     LEFT JOIN sncf_produtos f ON ((f.sku = u.sku)))
     LEFT JOIN bl b ON ((b.sku = u.sku)))
     LEFT JOIN sh s ON ((s.sku = u.sku)));
CREATE OR REPLACE VIEW public.vw_produto_imagem_final WITH (security_invoker = true) AS
WITH fop_exata AS (
         SELECT DISTINCT ON (v.cod_cadastro) v.cod_cadastro AS cod,
            f.url
           FROM (fop_foto_vinculo v
             JOIN fop_foto f ON ((f.id = v.foto_id)))
          WHERE v.exata
          ORDER BY v.cod_cadastro, v.foto_updated_at DESC NULLS LAST, f.updated_at DESC NULLS LAST
        ), fop_cor_cod AS (
         SELECT DISTINCT ON (v.cod_cadastro) v.cod_cadastro AS cod,
            f.url
           FROM (fop_foto_vinculo v
             JOIN fop_foto f ON ((f.id = v.foto_id)))
          WHERE (NOT v.exata)
          ORDER BY v.cod_cadastro, v.qtd_cods, v.foto_updated_at DESC NULLS LAST
        ), copia AS (
         SELECT DISTINCT ON (pm.cod_cadastro) pm.cod_cadastro, COALESCE(pm.url_800, pm.url_original) AS url
           FROM produto_midia pm
          WHERE pm.ativo AND pm.tipo = 'foto'::text AND COALESCE(pm.url_800, pm.url_original) IS NOT NULL
          ORDER BY pm.cod_cadastro, pm.principal DESC NULLS LAST, pm.ordem NULLS LAST, pm.created_at
        ), propria AS (
         SELECT produto_foto.cod_cadastro,
            produto_foto.url
           FROM produto_foto
          WHERE produto_foto.principal
        ), shop AS (
         SELECT upper(vw_produto_imagem.sku) AS sku,
            vw_produto_imagem.imagem_url,
            vw_produto_imagem.fonte
           FROM vw_produto_imagem
        ), fop_cor AS (
         SELECT DISTINCT ON (fop_foto.colecao, fop_foto.cor) fop_foto.colecao,
            fop_foto.cor,
            fop_foto.url
           FROM fop_foto
          WHERE ((fop_foto.kind = 'produto'::text) AND (fop_foto.colecao IS NOT NULL) AND (fop_foto.cor IS NOT NULL))
          ORDER BY fop_foto.colecao, fop_foto.cor, fop_foto.updated_at DESC NULLS LAST
        ), fop_col AS (
         SELECT DISTINCT ON (fop_foto.colecao) fop_foto.colecao,
            fop_foto.url
           FROM fop_foto
          WHERE ((fop_foto.kind = 'colecao'::text) AND (fop_foto.colecao IS NOT NULL))
          ORDER BY fop_foto.colecao, fop_foto.updated_at DESC NULLS LAST
        )
 SELECT p.sku,
    p.cod_cadastro,
    p.nome_comercial,
    p.colecao,
    p.cor_nome,
    COALESCE(pr.url, cp.url, fx.url,
        CASE
            WHEN (s.fonte = 'variante'::text) THEN s.imagem_url
            ELSE NULL::text
        END, fk.url, s.imagem_url, fc.url, fl.url) AS imagem_url,
        CASE
            WHEN (pr.url IS NOT NULL) THEN 'propria'::text
            WHEN (cp.url IS NOT NULL) THEN 'produto'::text
            WHEN (fx.url IS NOT NULL) THEN 'produto'::text
            WHEN (s.fonte = 'variante'::text) THEN 'produto'::text
            WHEN (fk.url IS NOT NULL) THEN 'cor'::text
            WHEN (s.fonte = ANY (ARRAY['produto'::text, 'galeria'::text])) THEN 'produto_shopify'::text
            WHEN (s.fonte = 'cor'::text) THEN 'cor'::text
            WHEN (fc.url IS NOT NULL) THEN 'cor'::text
            WHEN (fl.url IS NOT NULL) THEN 'colecao'::text
            ELSE NULL::text
        END AS origem,
    ((cp.url IS NOT NULL) OR (fx.url IS NOT NULL) OR (pr.url IS NOT NULL) OR (s.fonte = 'variante'::text)) AS imagem_do_produto,
        CASE
            WHEN (pr.url IS NOT NULL) THEN 'propria'::text
            WHEN (cp.url IS NOT NULL) THEN 'sncf'::text
            WHEN (fx.url IS NOT NULL) THEN 'fop'::text
            WHEN (s.fonte = 'variante'::text) THEN 'shopify'::text
            WHEN (fk.url IS NOT NULL) THEN 'fop_cor'::text
            WHEN (s.imagem_url IS NOT NULL) THEN 'shopify'::text
            WHEN (fc.url IS NOT NULL) THEN 'fop_cor'::text
            WHEN (fl.url IS NOT NULL) THEN 'fop_colecao'::text
            ELSE NULL::text
        END AS fonte_url
   FROM (((((((sncf_produtos p
     LEFT JOIN fop_exata fx ON ((fx.cod = p.cod_cadastro)))
     LEFT JOIN propria pr ON ((pr.cod_cadastro = p.cod_cadastro)))
     LEFT JOIN copia cp ON ((cp.cod_cadastro = p.cod_cadastro)))
     LEFT JOIN shop s ON ((s.sku = upper(p.sku))))
     LEFT JOIN fop_cor_cod fk ON ((fk.cod = p.cod_cadastro)))
     LEFT JOIN fop_cor fc ON (((fc.colecao = p.colecao) AND (fc.cor = p.cor_nome))))
     LEFT JOIN fop_col fl ON ((fl.colecao = p.colecao)));
CREATE OR REPLACE VIEW public.vw_midia_produto_gestao WITH (security_invoker = true) AS
WITH m AS (
         SELECT produto_midia.cod_cadastro,
            count(DISTINCT produto_midia.origem_ref) FILTER (WHERE (produto_midia.tipo = 'foto'::text)) AS n_fotos,
            count(DISTINCT produto_midia.origem_ref) FILTER (WHERE ((produto_midia.tipo = 'foto'::text) AND (produto_midia.url_original IS NOT NULL))) AS n_fotos_copiadas,
            count(DISTINCT produto_midia.origem_ref) FILTER (WHERE ((produto_midia.tipo = 'foto'::text) AND (produto_midia.url_original IS NULL) AND (produto_midia.tentativas >= 3))) AS n_fotos_falha,
            count(DISTINCT produto_midia.origem_ref) FILTER (WHERE (produto_midia.tipo = 'video'::text)) AS n_videos,
            count(DISTINCT produto_midia.origem_ref) FILTER (WHERE ((produto_midia.tipo = 'video'::text) AND (produto_midia.video_status = 'copiado'::text))) AS n_videos_copiados,
            max(produto_midia.espelhado_em) AS espelhado_em
           FROM produto_midia
          WHERE produto_midia.ativo
          GROUP BY produto_midia.cod_cadastro
        ), pr AS (
         SELECT produto_foto.cod_cadastro,
            count(*) AS n_proprias,
            bool_or(produto_foto.principal) AS tem_principal
           FROM produto_foto
          GROUP BY produto_foto.cod_cadastro
        ), fx AS (
         SELECT DISTINCT fop_foto_vinculo.cod_cadastro
           FROM fop_foto_vinculo
          WHERE fop_foto_vinculo.exata
        ), bl AS (
         SELECT upper(x.sku) AS sku,
            (jsonb_array_length(COALESCE((p.detalhe_payload #> '{midia,imagens,internas}'::text[]), '[]'::jsonb)) + jsonb_array_length(COALESCE((p.detalhe_payload #> '{midia,imagens,externas}'::text[]), '[]'::jsonb))) AS n_fotos_bling,
            p.detalhe_lido_em AS bling_lido_em
           FROM (vw_produto_crosswalk x
             JOIN produtos p ON ((p.bling_id = x.bling_id_canonico)))
        )
 SELECT s.cod_cadastro,
    s.sku,
    s.nome_comercial,
    s.colecao,
    s.cor_nome,
    s.ativo,
    f.imagem_url AS foto_principal_url,
    f.origem AS foto_origem,
    COALESCE(f.imagem_do_produto, false) AS foto_do_produto,
    COALESCE(m.n_fotos, (0)::bigint) AS n_fotos,
    COALESCE(m.n_fotos_copiadas, (0)::bigint) AS n_fotos_copiadas,
    COALESCE(m.n_fotos_falha, (0)::bigint) AS n_fotos_falha,
    COALESCE(m.n_videos, (0)::bigint) AS n_videos,
    COALESCE(m.n_videos_copiados, (0)::bigint) AS n_videos_copiados,
    COALESCE(pr.n_proprias, (0)::bigint) AS n_proprias,
    bl.n_fotos_bling,
    bl.bling_lido_em,
    m.espelhado_em,
        CASE
            WHEN (f.imagem_url IS NULL) THEN 'sem_foto'::text
            WHEN (NOT COALESCE(f.imagem_do_produto, false)) THEN 'so_cor_colecao'::text
            ELSE 'com_foto'::text
        END AS situacao,
    f.fonte_url AS foto_fonte
   FROM (((((sncf_produtos s
     LEFT JOIN vw_produto_imagem_final f ON ((f.sku = s.sku)))
     LEFT JOIN m ON ((m.cod_cadastro = s.cod_cadastro)))
     LEFT JOIN pr ON ((pr.cod_cadastro = s.cod_cadastro)))
     LEFT JOIN fx ON ((fx.cod_cadastro = s.cod_cadastro)))
     LEFT JOIN bl ON ((bl.sku = upper(s.sku))));
DO $x$ DECLARE d text; BEGIN
  d := pg_get_functiondef('public.fn_mesa_produto(jsonb)'::regprocedure);
  IF position('nulls last, m.cod_cadastro), ''[]''' in d) = 0 THEN RAISE EXCEPTION 'fn_mesa_produto: trecho de ordem não encontrado'; END IF;
  d := replace(d, 'nulls last, m.cod_cadastro), ''[]''', 'nulls last, m.cod_cadastro, m.sku), ''[]''');
  d := replace(d, E'nulls last, m.cod_cadastro\n          limit', E'nulls last, m.cod_cadastro, m.sku\n          limit');
  EXECUTE d;
END $x$;