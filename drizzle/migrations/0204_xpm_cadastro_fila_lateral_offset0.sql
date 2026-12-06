SET LOCAL lock_timeout = '3s';
-- OFFSET 0 no lateral: impede o planner de puxar fn_xpm_payload_cadastro para a projeção
-- do scan de sncf_produtos (rodava para todos os produtos antes do filtro de classe/fase;
-- 18,7 s → ~29 ms). Não remover.
CREATE OR REPLACE VIEW public.vw_xpm_cadastro_fila WITH (security_invoker = true) AS
 SELECT d.cod_cadastro,
    d.sku,
    d.nome_comercial,
    d.colecao,
    d.grupo,
    d.fase,
    d.chegada_prevista,
    d.pedido_importacao,
        CASE
            WHEN d.fase = 'ativo'::text THEN 'vendavel'::text
            ELSE 'pre_venda'::text
        END AS tipo_fila,
    COALESCE((pl.j ->> 'pode_enviar'::text)::boolean, false) AS pronto,
    COALESCE(ARRAY( SELECT jsonb_array_elements_text(pl.j -> 'bloqueios'::text) AS jsonb_array_elements_text), '{}'::text[]) AS bloqueios,
    pl.j ->> 'aviso_corte'::text AS aviso,
    cm.categoria_descricao AS categoria_xpm,
    (pl.j -> 'passo_1_produto'::text) ->> 'descricao'::text AS descricao_xpm,
    (pl.j -> 'passo_1_produto'::text) ->> 'descricaoReduzida'::text AS descricao_reduzida_xpm,
    (pl.j -> 'passo_2_produto_sku'::text) ->> 'codigo'::text AS ean_xpm,
    ((pl.j -> 'passo_1_produto'::text) ->> 'pesoUnitario'::text)::numeric AS peso_kg,
    ((pl.j -> 'passo_1_produto'::text) ->> 'largura'::text)::numeric AS largura_m,
    ((pl.j -> 'passo_1_produto'::text) ->> 'altura'::text)::numeric AS altura_m,
    ((pl.j -> 'passo_1_produto'::text) ->> 'comprimento'::text)::numeric AS comprimento_m,
    ((pl.j -> 'passo_2_produto_sku'::text) ->> 'lastro'::text)::integer AS lastro,
    ((pl.j -> 'passo_2_produto_sku'::text) ->> 'camada'::text)::integer AS camada,
    (pl.j -> 'passo_2_produto_sku'::text) ->> 'descricao'::text AS embalagem_xpm,
    p.ean AS ean_sncf,
    p.dun
   FROM vw_xpm_cadastro_divergencia d
     JOIN sncf_produtos p ON p.sku = d.sku
     LEFT JOIN xpm_categoria_map cm ON cm.grupo = d.grupo
     LEFT JOIN LATERAL ( SELECT fn_xpm_payload_cadastro(d.sku) AS j OFFSET 0) pl ON true
  WHERE (d.classe = ANY (ARRAY['FALTA_NO_XPM'::text, 'FALTA_NO_XPM_E_VENDAVEL'::text])) AND (p.fase_sncf = ANY (ARRAY['em_transito'::text, 'operacional'::text]));