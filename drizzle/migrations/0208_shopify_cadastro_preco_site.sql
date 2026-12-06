SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_shopify_cadastro_fila AS
 WITH sem_anuncio AS MATERIALIZED (
         SELECT vw_shopify_sem_anuncio.sku FROM vw_shopify_sem_anuncio
        UNION
         SELECT l.sku
           FROM ((importacao_linha l
             JOIN importacao_pedido ip ON ((ip.id = l.importacao_pedido_id)))
             JOIN sncf_produtos pp ON (((pp.sku = l.sku) AND (pp.fase = 'pre_venda'::text))))
          WHERE ((COALESCE(ip.data_chegada, ip.eta) >= (CURRENT_DATE - 60)) AND (COALESCE(ip.data_chegada, ip.eta) <= (CURRENT_DATE + 30)))
        ), existe AS MATERIALIZED (
         SELECT DISTINCT unnest(ARRAY[vw_shopify_variante.sku_por_sku, vw_shopify_variante.sku_por_ean, vw_shopify_variante.sku_por_sufixo]) AS sku
           FROM vw_shopify_variante
          WHERE (vw_shopify_variante.status IS DISTINCT FROM 'deleted'::text)
        ), sem_codigo AS MATERIALIZED (
         SELECT DISTINCT vw_shopify_variante.title
           FROM vw_shopify_variante
          WHERE ((vw_shopify_variante.status IS DISTINCT FROM 'deleted'::text) AND (vw_shopify_variante.sku_shopify IS NULL) AND (vw_shopify_variante.barcode_shopify IS NULL) AND (NOT vw_shopify_variante.eh_kit))
        ), nvar AS MATERIALIZED (
         SELECT vw_shopify_variante.shopify_id, count(*) AS n
           FROM vw_shopify_variante
          GROUP BY vw_shopify_variante.shopify_id
        ), agrupados AS MATERIALIZED (
         SELECT DISTINCT a.codigo_shopify, v.shopify_id, v.title
           FROM ((vw_shopify_variante v
             JOIN nvar ON (((nvar.shopify_id = v.shopify_id) AND (nvar.n > 1))))
             JOIN vw_shopify_atributos_produto a ON ((a.sku = COALESCE(v.sku_por_sku, v.sku_por_ean, v.sku_por_sufixo))))
          WHERE ((v.status IS DISTINCT FROM 'deleted'::text) AND (NOT v.eh_kit) AND (a.codigo_shopify IS NOT NULL))
        ), base AS (
         SELECT p.sku, p.nome_comercial, p.preco_atacado, p.peso_g, p.multiplos, p.ativo, p.atualizado_em,
            p.altura_cm, p.largura_cm, p.profundidade_cm, p.ean, p.ncm, p.cest, p.marca, p.linha, p.grupo,
            p.tipo, p.colecao, p.cor_nome, p.tamanho_numero, p.descricao_produto, p.tipo_embalagem, p.material,
            p.material_descritivo, p.nome_completo, p.origem_fisc, p.origem_prod, p.preco_custo, p.preco_varejo,
            p.preco_site, p.cor, p.estampa, p.nome_operacional, p.cod_cadastro, p.fase, p.departamento, p.categoria,
            p.dun, p.familia, p.qtd_kit, p.canal_venda, p.fase_alterada_por, p.fase_alterada_motivo,
            (EXISTS ( SELECT 1
                   FROM (produto_ficha_nascimento f
                     CROSS JOIN LATERAL ( SELECT (to_jsonb(p.*) ->> f.campo) AS valor) m)
                  WHERE ((f.exigido_para = 'medicao'::text) AND
                        CASE
                            WHEN ((m.valor IS NULL) OR (btrim(m.valor) = ''::text)) THEN true
                            WHEN (btrim(m.valor) ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'::text) THEN ((btrim(m.valor))::numeric <= (0)::numeric)
                            ELSE false
                        END))) AS aguardando_medicao,
            a.codigo_shopify, a.colecoes_shopify, a.sigla_shopify,
            ( SELECT min(g.title) AS min FROM agrupados g WHERE (g.codigo_shopify = a.codigo_shopify)) AS produto_agrupado,
            ( SELECT min(g.shopify_id) AS min FROM agrupados g WHERE (g.codigo_shopify = a.codigo_shopify)) AS produto_agrupado_id,
            ( SELECT count(DISTINCT g.shopify_id) AS count FROM agrupados g WHERE (g.codigo_shopify = a.codigo_shopify)) AS n_agrupados,
            (COALESCE(((fn_bling_resolver_produto(p.sku) ->> 'ok'::text))::boolean, false) OR ((p.fase = 'pre_venda'::text) AND COALESCE(((fn_bling_resolver_produto(p.sku) ->> 'card_inativo'::text))::boolean, false))) AS bling_ok,
            (EXISTS ( SELECT 1 FROM xpm_produtos_cache x
                  WHERE (upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, 'XPM'::text))))) AS xpm_ok,
            (EXISTS ( SELECT 1 FROM sem_codigo sc
                  WHERE ((NULLIF(btrim(p.colecao), ''::text) IS NOT NULL) AND (sc.title ~~* (('%'::text || p.colecao) || '%'::text))))) AS colecao_variante_sem_codigo
           FROM ((sncf_produtos p
             JOIN sem_anuncio s ON ((s.sku = p.sku)))
             JOIN vw_shopify_atributos_produto a ON ((a.sku = p.sku)))
          WHERE (NOT (EXISTS ( SELECT 1 FROM existe e WHERE (e.sku = p.sku))))
        )
 SELECT cod_cadastro, sku, fase, canal_venda, nome_comercial, marca, grupo, tipo, familia, preco_varejo, ean, peso_g,
    (NULLIF(btrim(descricao_produto), ''::text) IS NOT NULL) AS tem_descricao,
    (EXISTS ( SELECT 1 FROM vw_produto_imagem_final fi
          WHERE ((fi.cod_cadastro = b.cod_cadastro) AND fi.imagem_do_produto))) AS tem_foto,
    array_remove(ARRAY[
        CASE WHEN aguardando_medicao THEN 'aguardando_medicao'::text ELSE NULL::text END,
        CASE WHEN (NULLIF(btrim(descricao_produto), ''::text) IS NULL) THEN 'sem_descricao'::text ELSE NULL::text END,
        CASE WHEN (NOT (EXISTS ( SELECT 1 FROM vw_produto_imagem_final fi
              WHERE ((fi.cod_cadastro = b.cod_cadastro) AND fi.imagem_do_produto)))) THEN 'sem_foto'::text ELSE NULL::text END,
        CASE WHEN (COALESCE(preco_site, (0)::numeric) <= (0)::numeric) THEN 'sem_preco_site'::text ELSE NULL::text END,
        CASE WHEN (NULLIF(btrim(ean), ''::text) IS NULL) THEN 'sem_ean'::text ELSE NULL::text END,
        CASE WHEN (COALESCE(peso_g, (0)::numeric) <= (0)::numeric) THEN 'sem_peso'::text ELSE NULL::text END,
        CASE WHEN (NOT bling_ok) THEN 'sem_card_bling'::text ELSE NULL::text END,
        CASE WHEN (NOT xpm_ok) THEN 'sem_xpm'::text ELSE NULL::text END,
        CASE WHEN (codigo_shopify IS NULL) THEN 'sem_sigla_colecao'::text ELSE NULL::text END,
        CASE WHEN colecao_variante_sem_codigo THEN 'colecao_variante_sem_codigo'::text ELSE NULL::text END,
        CASE WHEN (produto_agrupado IS NOT NULL) THEN 'produto_agrupado_existe'::text ELSE NULL::text END,
        CASE WHEN (n_agrupados > 1) THEN 'mais_de_um_produto_agrupado'::text ELSE NULL::text END], NULL::text) AS avisos,
    ((COALESCE(preco_site, (0)::numeric) > (0)::numeric) AND (NULLIF(btrim(nome_comercial), ''::text) IS NOT NULL) AND bling_ok AND xpm_ok AND (codigo_shopify IS NOT NULL) AND (NOT colecao_variante_sem_codigo) AND (produto_agrupado IS NULL) AND (NOT aguardando_medicao)) AS pode_enviar,
    codigo_shopify, colecoes_shopify, produto_agrupado, produto_agrupado_id,
    ((COALESCE(preco_site, (0)::numeric) > (0)::numeric) AND bling_ok AND xpm_ok AND (NOT colecao_variante_sem_codigo) AND (produto_agrupado IS NOT NULL) AND (n_agrupados = 1) AND (NOT aguardando_medicao)) AS pode_adicionar_variante,
    CASE WHEN (fase = 'pre_venda'::text) THEN 'rascunho_antecipado'::text ELSE 'ativo'::text END AS modo,
    ( SELECT min(COALESCE(ip.data_chegada, ip.eta)) AS min
           FROM (importacao_linha l
             JOIN importacao_pedido ip ON ((ip.id = l.importacao_pedido_id)))
          WHERE ((l.sku = b.sku) AND (COALESCE(ip.data_chegada, ip.eta) >= (CURRENT_DATE - 60)))) AS chegada_prevista,
    colecao,
    preco_site
   FROM base b;