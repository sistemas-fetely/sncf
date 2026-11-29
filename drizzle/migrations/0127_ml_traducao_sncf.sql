SET LOCAL lock_timeout = '3s';

CREATE TABLE public.ml_categoria_map (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grupo text NOT NULL,
  tipo text NULL,
  categoria_path text NOT NULL,
  categoria_id text NULL,
  ativo boolean NOT NULL DEFAULT true,
  observacao text
);
CREATE UNIQUE INDEX ml_categoria_map_grupo_tipo_uk ON public.ml_categoria_map (grupo, coalesce(tipo,''));

CREATE TABLE public.ml_atributo_map (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_path text NOT NULL,
  coluna text NOT NULL,
  fonte text NOT NULL CHECK (fonte IN ('fixo','campo','regra','vazio')),
  valor text NULL,
  ordem int,
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (categoria_path, coluna)
);

CREATE TABLE public.ml_cor_ajuste (
  cor_sncf text PRIMARY KEY,
  cor_ml text NOT NULL
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ml_categoria_map, public.ml_atributo_map, public.ml_cor_ajuste TO authenticated;
GRANT ALL ON public.ml_categoria_map, public.ml_atributo_map, public.ml_cor_ajuste TO service_role;
ALTER TABLE public.ml_categoria_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_atributo_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_cor_ajuste ENABLE ROW LEVEL SECURITY;

CREATE POLICY ml_categoria_map_leitura ON public.ml_categoria_map FOR SELECT TO authenticated USING (true);
CREATE POLICY ml_categoria_map_escrita ON public.ml_categoria_map FOR ALL TO authenticated
  USING (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()))
  WITH CHECK (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()));
CREATE POLICY ml_atributo_map_leitura ON public.ml_atributo_map FOR SELECT TO authenticated USING (true);
CREATE POLICY ml_atributo_map_escrita ON public.ml_atributo_map FOR ALL TO authenticated
  USING (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()))
  WITH CHECK (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()));
CREATE POLICY ml_cor_ajuste_leitura ON public.ml_cor_ajuste FOR SELECT TO authenticated USING (true);
CREATE POLICY ml_cor_ajuste_escrita ON public.ml_cor_ajuste FOR ALL TO authenticated
  USING (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()))
  WITH CHECK (public.usuario_tem_acao('acao.marketplace.sincronizar', auth.uid()));

INSERT INTO public.ml_categoria_map (grupo, tipo, categoria_path, categoria_id, observacao) VALUES
 ('Vela', NULL, 'Festas e Lembrancinhas > Decoração de Festa > Estrelinhas e Velas', 'MLB256822', NULL),
 ('Prato', NULL, 'Festas e Lembrancinhas > Descartáveis para Festa > Pratos', NULL, NULL),
 ('Bowl', NULL, 'Festas e Lembrancinhas > Descartáveis para Festa > Pratos', NULL, NULL),
 ('Guardanapo', NULL, 'Festas e Lembrancinhas > Descartáveis para Festa > Guardanapos', 'MLB256844', NULL),
 ('Bandeja', NULL, 'Festas e Lembrancinhas > Descartáveis para Festa > Bandejas', NULL, NULL),
 ('Copo', NULL, 'Festas e Lembrancinhas > Descartáveis para Festa > Copos Descartáveis', NULL, NULL),
 ('Copos e Taças', NULL, 'Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos', 'MLB192369', NULL),
 ('Jogo Americano', NULL, 'Casa, Móveis e Decoração > Têxteis de Casa e Decoração > Roupa de Mesa e Sousplats > Jogo Americano', 'MLB186057', NULL),
 ('Talheres', NULL, 'Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Talheres > Faqueiros', NULL, NULL),
 ('Mobile', NULL, 'Bandeirinhas e guirlandas', 'MLB457468', 'caminho completo a capturar no modelo');

INSERT INTO public.ml_atributo_map (categoria_path, coluna, fonte, valor, ordem) VALUES
 ('*','Título','regra','titulo',1),
 ('*','Condição','fixo','Novo',2),
 ('*','Código universal de produto','campo','ean',3),
 ('*','Varia por: Nome comercial da cor','campo','cor_nome',4),
 ('*','Fotos','regra','fotos',5),
 ('*','SKU','campo','sku',6),
 ('*','Estoque','fixo','1',7),
 ('*','Preço [R$]','regra','preco_ml',8),
 ('*','Formato de venda','regra','formato',9),
 ('*','Descrição','regra','descricao',10),
 ('*','Largura (cm)','regra','embalagem',11),
 ('*','Altura (cm)','regra','embalagem',12),
 ('*','Profundidade (cm)','regra','embalagem',13),
 ('*','Peso físico (kg)','regra','embalagem',14),
 ('*','Tipo de anúncio','regra','tipo_anuncio',15),
 ('*','Forma de envio','fixo','Mercado Envios',16),
 ('*','Custo de envio','fixo','Por conta do comprador',17),
 ('*','Retirar pessoalmente','fixo','Concordo',18),
 ('*','Tipo de garantia','fixo','Garantia do vendedor',19),
 ('*','Tempo de garantia','fixo','30',20),
 ('*','Unidade de Tempo de garantia','fixo','dias',21),
 ('*','Marca','fixo','FETELY',22),
 ('*','Modelo','campo','colecao',23),
 ('*','Linha','campo','linha',24),
 ('*','Cor','regra','cor',25);

INSERT INTO public.ml_atributo_map (categoria_path, coluna, fonte, valor, ordem)
SELECT c.p, v.coluna, v.fonte, v.valor, v.ordem FROM (VALUES
 ('V','Tipo de produto','fixo','Vela',100),('V','Set','fixo','Não',101),('V','Forma','regra','forma_vela',102),
 ('V','Material','fixo','Cera',103),('V','Quantidade','campo','qtd_kit',104),('V','Quantidade de unidades','campo','qtd_kit',105),
 ('V','Altura','regra','tamanho_num',106),('V','Unidade de Altura','fixo','cm',107),('V','Base','fixo','Não',108),
 ('G','Quantidade de embalagens','fixo','1',100),('G','Quantidade de guardanapos por embalagem','campo','qtd_kit',101),('G','Quantidade de camadas','fixo','3',102),
 ('P','Quantidade de pratos','campo','qtd_kit',100),('P','Diâmetro','regra','tamanho_num',101),('P','Unidade de Diâmetro','fixo','cm',102),('P','Material','fixo','Papel',103),
 ('B','Quantidade de unidades','campo','qtd_kit',100),('B','Material','fixo','Papel',101),('B','Forma','regra','forma_por_tipo',102),
 ('B','Comprimento','regra','tamanho_num',103),('B','Unidade de Comprimento','fixo','cm',104),('B','Descartável','fixo','Sim',105),
 ('C','Quantidade de copos','campo','qtd_kit',100),('C','Capacidade em volume','regra','tamanho_num',101),('C','Unidade de Capacidade em volume','fixo','mL',102),('C','Material','fixo','Papel',103),
 ('T','Tipo de produto','fixo','Taças',100),('T','Quantidade de copos','campo','qtd_kit',101),('T','Capacidade em volume','regra','tamanho_num',102),
 ('T','Unidade de Capacidade em volume','fixo','mL',103),('T','Bebidas recomendadas','regra','bebida_por_tipo',104),('T','Material','fixo','Acrílico',105),('T','Descartável','fixo','Não',106),
 ('J','Quantidade de americanos','campo','qtd_kit',100),('J','Forma','regra','forma_por_tipo',101),('J','Diâmetro','regra','tamanho_num',102),
 ('J','Comprimento','regra','tamanho_num',103),('J','Unidade de Diâmetro','fixo','cm',104),('J','Unidade de Comprimento','fixo','cm',105),
 ('J','Material','fixo','Papel',106),('J','Descartável','fixo','Não',107)
) v(k, coluna, fonte, valor, ordem)
JOIN (VALUES
 ('V','Festas e Lembrancinhas > Decoração de Festa > Estrelinhas e Velas'),
 ('G','Festas e Lembrancinhas > Descartáveis para Festa > Guardanapos'),
 ('P','Festas e Lembrancinhas > Descartáveis para Festa > Pratos'),
 ('B','Festas e Lembrancinhas > Descartáveis para Festa > Bandejas'),
 ('C','Festas e Lembrancinhas > Descartáveis para Festa > Copos Descartáveis'),
 ('T','Casa, Móveis e Decoração > Cozinha > Louça e Artigos para Servir > Louça > Taças e Copos'),
 ('J','Casa, Móveis e Decoração > Têxteis de Casa e Decoração > Roupa de Mesa e Sousplats > Jogo Americano')
) c(k, p) USING (k);

INSERT INTO public.ml_cor_ajuste (cor_sncf, cor_ml) VALUES
 ('Prata','Prateado'),('Bordo','Bordô'),('Lilas','Lilás'),('Verde Agua','Água'),('Rose','Rosa-claro'),('Rosé','Rosa-claro');

CREATE VIEW public.vw_ml_ficha_produto WITH (security_invoker = true) AS
WITH prod AS (
  SELECT p.*, to_jsonb(p) AS j,
    (SELECT m.categoria_path FROM public.ml_categoria_map m
      WHERE m.ativo AND m.grupo = p.grupo AND (m.tipo IS NULL OR m.tipo = p.tipo)
      ORDER BY (m.tipo IS NOT NULL) DESC LIMIT 1) AS cat
  FROM public.sncf_produtos p WHERE p.ativo
),
attr AS (
  SELECT DISTINCT ON (pr.cod_cadastro, pr.sku, a.coluna) pr.cod_cadastro, pr.sku, a.coluna,
    CASE a.fonte
      WHEN 'fixo' THEN a.valor
      WHEN 'vazio' THEN ''
      WHEN 'campo' THEN pr.j ->> a.valor
      ELSE CASE a.valor
        WHEN 'cor' THEN CASE WHEN pr.cor IN ('Colorido','Pastel') THEN ''
                             ELSE coalesce((SELECT c.cor_ml FROM public.ml_cor_ajuste c WHERE c.cor_sncf = pr.cor), pr.cor) END
        WHEN 'formato' THEN CASE WHEN coalesce(pr.qtd_kit,1) > 1 THEN 'Pack' ELSE 'Unidade' END
        WHEN 'tamanho_num' THEN
          CASE WHEN pr.grupo = 'Jogo Americano' AND a.coluna = 'Diâmetro' AND pr.tipo IS DISTINCT FROM 'Redondo' THEN NULL
               WHEN pr.grupo = 'Jogo Americano' AND a.coluna = 'Comprimento' AND pr.tipo = 'Redondo' THEN NULL
               ELSE replace(substring(pr.tamanho_numero FROM '[0-9]+(?:[.,][0-9]+)?'), ',', '.') END
        WHEN 'forma_vela' THEN CASE WHEN pr.is_vela_numerica THEN 'Número' ELSE '' END
        WHEN 'forma_por_tipo' THEN CASE pr.tipo WHEN 'Redondo' THEN 'Redonda' WHEN 'Redonda' THEN 'Redonda'
             WHEN 'Quadrado' THEN 'Quadrada' WHEN 'Retangular' THEN CASE WHEN pr.grupo = 'Bandeja' THEN 'Retangular' ELSE '' END ELSE '' END
        WHEN 'bebida_por_tipo' THEN CASE pr.tipo WHEN 'Vinho' THEN 'Vinho' WHEN 'Champagne' THEN 'Champanhe' ELSE '' END
        ELSE NULL END
    END AS v,
    a.fonte, a.valor AS regra
  FROM prod pr
  JOIN public.ml_atributo_map a ON a.ativo AND (a.categoria_path = '*' OR a.categoria_path = pr.cat)
  WHERE pr.cat IS NOT NULL
  ORDER BY pr.cod_cadastro, pr.sku, a.coluna, (a.categoria_path = '*')
)
SELECT pr.cod_cadastro, pr.sku, pr.grupo, pr.tipo, pr.cat AS categoria_path, (pr.cat IS NULL) AS sem_categoria,
  coalesce((SELECT jsonb_object_agg(x.coluna, x.v) FROM attr x
            WHERE x.cod_cadastro IS NOT DISTINCT FROM pr.cod_cadastro AND x.sku = pr.sku
              AND x.v IS NOT NULL
              AND NOT (x.fonte = 'regra' AND x.regra IN ('titulo','fotos','preco_ml','descricao','embalagem','tipo_anuncio'))),
           '{}'::jsonb) AS valores
FROM prod pr;

GRANT SELECT ON public.vw_ml_ficha_produto TO authenticated;
GRANT SELECT ON public.vw_ml_ficha_produto TO service_role;