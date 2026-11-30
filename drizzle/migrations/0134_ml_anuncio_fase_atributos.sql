SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_ml_ficha_produto WITH (security_invoker=true) AS WITH prod AS ( SELECT p.sku, p.nome_comercial, p.preco_atacado, p.peso_g, p.multiplos, p.ativo, p.atualizado_em, p.altura_cm, p.largura_cm, p.profundidade_cm, p.ean, p.ncm, p.cest, p.marca, p.linha, p.grupo, p.tipo, p.colecao, p.cor_nome, p.tamanho_numero, p.descricao_produto, p.tipo_embalagem, p.material, p.material_descritivo, p.nome_completo, p.origem_fisc, p.origem_prod, p.preco_custo, p.preco_varejo, p.cor, p.estampa, p.nome_operacional, p.cod_cadastro, p.fase, p.departamento, p.categoria, p.dun, p.familia, p.qtd_kit, p.canal_venda, p.fase_alterada_por, p.fase_alterada_motivo, p.meta_descricao, p.tamanho_ref, p.sub_colecao, p.sub_colecao2, p.descricao_colecao, p.numero_vela, p.is_vela_numerica, p.preco_site, p.grupo_tributario_bling, p.curvavel_embalagem, p.codigo_externo, p.fase_sncf, to_jsonb(p.*) AS j, ( SELECT m.categoria_path FROM ml_categoria_map m WHERE (m.ativo AND (m.grupo = p.grupo) AND ((m.tipo IS NULL) OR (m.tipo = p.tipo))) ORDER BY (m.tipo IS NOT NULL) DESC LIMIT 1) AS cat FROM sncf_produtos p WHERE p.ativo ), attr AS ( SELECT DISTINCT ON (pr_1.cod_cadastro, pr_1.sku, a.coluna) pr_1.cod_cadastro, pr_1.sku, a.coluna, CASE a.fonte WHEN 'fixo'::text THEN a.valor WHEN 'vazio'::text THEN ''::text WHEN 'campo'::text THEN (pr_1.j ->> a.valor) ELSE CASE a.valor WHEN 'cor'::text THEN CASE WHEN (pr_1.cor = ANY (ARRAY['Colorido'::text, 'Pastel'::text])) THEN ''::text ELSE COALESCE(( SELECT c.cor_ml FROM ml_cor_ajuste c WHERE (c.cor_sncf = pr_1.cor)), pr_1.cor) END WHEN 'formato'::text THEN CASE WHEN (COALESCE(pr_1.qtd_kit, 1) > 1) THEN 'Pack'::text ELSE 'Unidade'::text END WHEN 'tamanho_num'::text THEN CASE WHEN ((pr_1.grupo = 'Jogo Americano'::text) AND (a.coluna = 'Diâmetro'::text) AND (pr_1.tipo IS DISTINCT FROM 'Redondo'::text)) THEN NULL::text WHEN ((pr_1.grupo = 'Jogo Americano'::text) AND (a.coluna = 'Comprimento'::text) AND (pr_1.tipo = 'Redondo'::text)) THEN NULL::text ELSE replace("substring"(pr_1.tamanho_numero, '[0-9]+(?:[.,][0-9]+)?'::text), ','::text, '.'::text) END WHEN 'forma_vela'::text THEN CASE WHEN pr_1.is_vela_numerica THEN 'Número'::text ELSE ''::text END WHEN 'forma_por_tipo'::text THEN CASE pr_1.tipo WHEN 'Redondo'::text THEN 'Redonda'::text WHEN 'Redonda'::text THEN 'Redonda'::text WHEN 'Quadrado'::text THEN 'Quadrada'::text WHEN 'Retangular'::text THEN 'Retangular'::text ELSE ''::text END WHEN 'bebida_por_tipo'::text THEN CASE pr_1.tipo WHEN 'Vinho'::text THEN 'Vinho'::text WHEN 'Champagne'::text THEN 'Champanhe'::text ELSE ''::text END WHEN 'largura_produto'::text THEN CASE WHEN (pr_1.tipo IN ('Retangular','Quadrado','Hexagonal') AND pr_1.altura_cm > 0 AND pr_1.largura_cm = NULLIF(replace(substring(pr_1.tamanho_numero, '[0-9]+(?:[.,][0-9]+)?'), ',', '.'), '')::numeric) THEN pr_1.altura_cm::text END WHEN 'unidade_largura_produto'::text THEN CASE WHEN (pr_1.tipo IN ('Retangular','Quadrado','Hexagonal') AND pr_1.altura_cm > 0 AND pr_1.largura_cm = NULLIF(replace(substring(pr_1.tamanho_numero, '[0-9]+(?:[.,][0-9]+)?'), ',', '.'), '')::numeric) THEN 'cm' END WHEN 'profundidade_produto'::text THEN CASE WHEN pr_1.profundidade_cm > 0 THEN pr_1.profundidade_cm::text END WHEN 'unidade_profundidade_produto'::text THEN CASE WHEN pr_1.profundidade_cm > 0 THEN 'cm' END ELSE NULL::text END END AS v, a.fonte, a.valor AS regra FROM (prod pr_1 JOIN ml_atributo_map a ON ((a.ativo AND ((a.categoria_path = '*'::text) OR (a.categoria_path = pr_1.cat))))) WHERE (pr_1.cat IS NOT NULL) ORDER BY pr_1.cod_cadastro, pr_1.sku, a.coluna, (a.categoria_path = '*'::text) ) SELECT cod_cadastro, sku, grupo, tipo, cat AS categoria_path, (cat IS NULL) AS sem_categoria, COALESCE(( SELECT jsonb_object_agg(x.coluna, x.v) AS jsonb_object_agg FROM attr x WHERE ((NOT (x.cod_cadastro IS DISTINCT FROM pr.cod_cadastro)) AND (x.sku = pr.sku) AND (x.v IS NOT NULL) AND (NOT ((x.fonte = 'regra'::text) AND (x.regra = ANY (ARRAY['titulo'::text, 'fotos'::text, 'preco_ml'::text, 'descricao'::text, 'embalagem'::text, 'tipo_anuncio'::text])))))), '{}'::jsonb) AS valores FROM prod pr;

ALTER TABLE public.produto_fase_sncf_dim ADD COLUMN IF NOT EXISTS ml_anuncio text CHECK (ml_anuncio IN ('nao','pausado','ativo'));
COMMENT ON COLUMN public.produto_fase_sncf_dim.ml_anuncio IS 'Anúncio novo no ML: nao = fora do gerador; pausado = entra e deve ficar pausado após importar; ativo = entra ativo.';
UPDATE public.produto_fase_sncf_dim SET ml_anuncio = CASE slug WHEN 'em_transito' THEN 'pausado' WHEN 'operacional' THEN 'ativo' ELSE 'nao' END WHERE ml_anuncio IS NULL;

CREATE OR REPLACE FUNCTION public.fn_ml_produtos_elegiveis(p_reset boolean DEFAULT false)
 RETURNS TABLE(id text, sku text, cod_cadastro text, nome_comercial text, preco_varejo numeric, exige_acao_nossa boolean, desde timestamp with time zone, categoria_path text, valores jsonb)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $f$
SELECT f.sku, f.sku, f.cod_cadastro, p.nome_comercial, p.preco_varejo, true, p.atualizado_em, f.categoria_path, f.valores
FROM public.vw_ml_ficha_produto f
JOIN public.sncf_produtos p ON p.sku=f.sku AND p.ativo
JOIN public.produto_fase_sncf_dim fd ON fd.slug = p.fase_sncf AND fd.ml_anuncio IN ('pausado','ativo')
WHERE f.sku IS NOT NULL AND f.categoria_path IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM public.produto_kit k WHERE k.sku=f.sku AND k.ativo)
AND CASE WHEN p_reset THEN true ELSE
  NOT EXISTS (SELECT 1 FROM public.bling_anuncio a WHERE a.sumiu_em IS NULL AND a.sku=f.sku)
  AND NOT EXISTS (SELECT 1 FROM public.ml_anuncio_planilha a WHERE a.sku=f.sku)
  AND NOT EXISTS (SELECT 1 FROM public.ml_ficha_planilha a WHERE a.sku=f.sku)
END;
$f$;

INSERT INTO public.ml_atributo_map (categoria_path, coluna, fonte, valor, ativo) VALUES
('Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos','Produto personalizado','fixo','Não',true),
('Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos','Tampa','fixo','Não',true),
('Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos','Apto para lava-louças','fixo','Não',true),
('Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos','Canudo','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Copos Descartáveis','Tapa','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Copos Descartáveis','Adequado para bebidas quentes','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Pratos','Biodegradável','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Pratos','Nome do desenho','campo','estampa',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Pés dobráveis','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Apto para lava-louças','fixo','Não',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Altura','regra','profundidade_produto',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Unidade de Altura','regra','unidade_profundidade_produto',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Largura','regra','largura_produto',true),
('Festas e Lembrancinhas > Descartáveis para Festa > Bandejas','Unidade de Largura','regra','unidade_largura_produto',true),
('Casa, Móveis e Decoração > Têxteis de Casa e Decoração > Roupa de Mesa e Sousplats > Jogo Americano','Largura','regra','largura_produto',true),
('Casa, Móveis e Decoração > Têxteis de Casa e Decoração > Roupa de Mesa e Sousplats > Jogo Americano','Unidade de Largura','regra','unidade_largura_produto',true)
ON CONFLICT (categoria_path, coluna) DO UPDATE SET fonte=EXCLUDED.fonte, valor=EXCLUDED.valor, ativo=true;