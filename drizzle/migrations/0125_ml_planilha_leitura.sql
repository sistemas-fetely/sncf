SET LOCAL lock_timeout = '3s';
CREATE TABLE public.ml_planilha_leitura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo text NOT NULL CHECK (tipo IN ('anuncios','fichas')),
  arquivo_nome text,
  lido_por uuid,
  lido_em timestamptz NOT NULL DEFAULT now(),
  total_linhas int NOT NULL DEFAULT 0,
  resumo jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE public.ml_anuncio_planilha (
  mlb text PRIMARY KEY,
  family_id text, product_number text, sku text, titulo text,
  estoque numeric, preco numeric, preco_promocional numeric,
  atacado jsonb, condicao text, descricao text, forma_entrega text, custo_envio text,
  tipo_anuncio text, estado text, garantia jsonb, categoria text,
  envio_altura_cm numeric, envio_largura_cm numeric, envio_profundidade_cm numeric, envio_peso_kg numeric,
  leitura_id uuid REFERENCES public.ml_planilha_leitura(id),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ml_ficha_planilha (
  mlb text PRIMARY KEY,
  family_id text, product_number text, sku text, domain_id text, category_id text,
  categoria_aba text, titulo text, atributos jsonb NOT NULL DEFAULT '{}'::jsonb,
  leitura_id uuid REFERENCES public.ml_planilha_leitura(id),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.ml_planilha_leitura, public.ml_anuncio_planilha, public.ml_ficha_planilha TO authenticated;
GRANT ALL ON public.ml_planilha_leitura, public.ml_anuncio_planilha, public.ml_ficha_planilha TO service_role;
ALTER TABLE public.ml_planilha_leitura ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_anuncio_planilha ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_ficha_planilha ENABLE ROW LEVEL SECURITY;
CREATE POLICY ml_planilha_leitura_leitura ON public.ml_planilha_leitura FOR SELECT TO authenticated USING (true);
CREATE POLICY ml_anuncio_planilha_leitura ON public.ml_anuncio_planilha FOR SELECT TO authenticated USING (true);
CREATE POLICY ml_ficha_planilha_leitura ON public.ml_ficha_planilha FOR SELECT TO authenticated USING (true);