SET LOCAL lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS public.shopee_categoria_map (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grupo text NOT NULL UNIQUE,
  categoria_id bigint NOT NULL,
  categoria_path text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  observacao text,
  definido_por text,
  definido_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.shopee_categoria_map TO authenticated;
GRANT ALL ON public.shopee_categoria_map TO service_role;
ALTER TABLE public.shopee_categoria_map ENABLE ROW LEVEL SECURITY;
CREATE POLICY shopee_categoria_map_leitura ON public.shopee_categoria_map FOR SELECT TO authenticated USING (true);
COMMENT ON TABLE public.shopee_categoria_map IS 'Grupo do produto → categoria da Shopee na planilha de criação. Aprovado por Flávio em 06/12/2026 (mapa-shopee-v1).';
INSERT INTO public.shopee_categoria_map (grupo, categoria_id, categoria_path, definido_por) VALUES
  ('Prato', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Bowl', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Bandeja', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Copo', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Guardanapo', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Talheres', 101267, 'Casa e Decoração/Artigos de Festa/Louça Descartável', 'Flávio 06/12/2026'),
  ('Copos e Taças', 101240, 'Casa e Decoração/Louça/Copos e Taças', 'Flávio 06/12/2026'),
  ('Vela', 101270, 'Casa e Decoração/Artigos de Festa/Outros', 'Flávio 06/12/2026'),
  ('Mobile', 101265, 'Casa e Decoração/Artigos de Festa/Cenários e Banners', 'Flávio 06/12/2026'),
  ('Jogo Americano', 101164, 'Casa e Decoração/Decoração/Toalhas de Mesa', 'Flávio 06/12/2026')
ON CONFLICT (grupo) DO NOTHING;

ALTER TABLE public.produto_fase_sncf_dim ADD COLUMN IF NOT EXISTS shopee_anuncio text;
UPDATE public.produto_fase_sncf_dim SET shopee_anuncio = ml_anuncio WHERE shopee_anuncio IS NULL;
COMMENT ON COLUMN public.produto_fase_sncf_dim.shopee_anuncio IS 'nao/pausado/ativo — decide se a fase entra no gerador Shopee; pausado vira aviso "pausar depois de importar".';

CREATE TABLE IF NOT EXISTS public.shopee_anuncio_novo_geracao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modelo_nome text NOT NULL,
  modelo_hash text NOT NULL UNIQUE,
  modelo_path text NOT NULL,
  arquivo_nome text NOT NULL,
  arquivo_path text NOT NULL,
  gerado_por uuid,
  gerado_em timestamptz NOT NULL DEFAULT now(),
  itens jsonb NOT NULL DEFAULT '[]'::jsonb,
  anunciado_em timestamptz
);
CREATE INDEX IF NOT EXISTS shopee_anuncio_novo_geracao_gerado_em_idx ON public.shopee_anuncio_novo_geracao (gerado_em DESC);
GRANT SELECT ON public.shopee_anuncio_novo_geracao TO authenticated;
GRANT ALL ON public.shopee_anuncio_novo_geracao TO service_role;
ALTER TABLE public.shopee_anuncio_novo_geracao ENABLE ROW LEVEL SECURITY;
CREATE POLICY shopee_anuncio_novo_geracao_leitura ON public.shopee_anuncio_novo_geracao FOR SELECT TO authenticated USING (true);
COMMENT ON TABLE public.shopee_anuncio_novo_geracao IS 'Trilha do gerador da planilha de criação Shopee; modelo_hash UNIQUE = cada modelo baixado gera uma vez. Arquivos em ml-planilhas/shopee/.';