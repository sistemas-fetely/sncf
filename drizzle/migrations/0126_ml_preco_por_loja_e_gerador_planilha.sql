-- ML PROCESSO ÚNICO PELA PLANILHA (decisão Flavio 29/11/2026 11h10). Escrita pelo Bling abandonada.
-- A referência de ml_preco_diferente deixa de ser sncf_produtos.preco_varejo (decisão B1, substituída)
-- e passa a ser produto_loja.preco da loja 'ml'. Sem preço ML definido = pendência, não divergência.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.produto_loja
  ADD COLUMN IF NOT EXISTS preco numeric(12,2),
  ADD COLUMN IF NOT EXISTS preco_atualizado_em timestamptz,
  ADD COLUMN IF NOT EXISTS preco_atualizado_por uuid;
COMMENT ON COLUMN public.produto_loja.preco IS 'Preço próprio do produto nesta loja (ML: referência de ml_preco_diferente). Escrita só por fn_produto_loja_definir_preco.';

CREATE OR REPLACE FUNCTION public.fn_produto_loja_definir_preco(p_sku text, p_loja_slug text, p_preco numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF auth.uid() IS NULL OR NOT public.usuario_tem_acao('acao.produto_corrigir_externo', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para definir o preço do produto na loja (acao.produto_corrigir_externo).';
  END IF;
  IF p_preco IS NOT NULL AND (p_preco <= 0 OR p_preco > 999999) THEN RAISE EXCEPTION 'Preço inválido: %.', p_preco; END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_dim WHERE slug = p_loja_slug AND ativo) THEN RAISE EXCEPTION 'Loja % não existe ou está inativa.', p_loja_slug; END IF;
  UPDATE produto_loja SET preco = round(p_preco, 2), preco_atualizado_em = now(), preco_atualizado_por = auth.uid()
   WHERE sku = p_sku AND loja = p_loja_slug;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'Produto % não tem linha na loja %.', p_sku, p_loja_slug; END IF;
  RETURN jsonb_build_object('ok', true, 'sku', p_sku, 'loja', p_loja_slug, 'preco', round(p_preco, 2));
END $$;
REVOKE ALL ON FUNCTION public.fn_produto_loja_definir_preco(text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_produto_loja_definir_preco(text, text, numeric) TO authenticated, service_role;

-- Planilhas do ML: arquivo original e posição de cada linha (base do gerador F2).
ALTER TABLE public.ml_planilha_leitura ADD COLUMN IF NOT EXISTS arquivo_path text;
ALTER TABLE public.ml_anuncio_planilha
  ADD COLUMN IF NOT EXISTS aba_planilha text,
  ADD COLUMN IF NOT EXISTS linha_planilha int;

CREATE TABLE public.ml_planilha_geracao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leitura_id uuid NOT NULL REFERENCES public.ml_planilha_leitura(id),
  gerado_por uuid,
  gerado_em timestamptz NOT NULL DEFAULT now(),
  alteracoes jsonb NOT NULL,
  arquivo_path text,
  conferida_leitura_id uuid REFERENCES public.ml_planilha_leitura(id),
  conferida_em timestamptz
);
COMMENT ON TABLE public.ml_planilha_geracao IS 'Trilha do que o SNCF pediu ao ML pela planilha. alteracoes = [{mlb,campo,valor,de,status: pedida|confirmada|nao_confirmada,valor_lido}]; conferida na leitura seguinte.';
CREATE INDEX ml_planilha_geracao_leitura_idx ON public.ml_planilha_geracao(leitura_id);
CREATE INDEX ml_planilha_geracao_conferida_idx ON public.ml_planilha_geracao(conferida_leitura_id);
CREATE INDEX ml_planilha_geracao_gerado_em_idx ON public.ml_planilha_geracao(gerado_em DESC);
GRANT SELECT ON public.ml_planilha_geracao TO authenticated;
GRANT ALL ON public.ml_planilha_geracao TO service_role;
ALTER TABLE public.ml_planilha_geracao ENABLE ROW LEVEL SECURITY;
CREATE POLICY ml_planilha_geracao_leitura ON public.ml_planilha_geracao FOR SELECT TO authenticated USING (true);

-- vw_ml_anuncio_gestao: mesmas colunas; diferenca_preco/preco_diferente agora contra o preço ML do SNCF.
CREATE OR REPLACE VIEW public.vw_ml_anuncio_gestao WITH (security_invoker = true) AS
 SELECT a.id, a.loja_bling_id, a.titulo, a.anuncio_loja_id, a.situacao,
    d.rotulo AS situacao_rotulo, d.cor AS situacao_cor, a.preco, a.preco_promocional, a.sku, a.cod_cadastro,
    p.nome_comercial, p.preco_varejo,
    CASE WHEN pl.preco IS NOT NULL THEN a.preco - pl.preco ELSE NULL::numeric END AS diferenca_preco,
    CASE WHEN a.anuncio_loja_id ~* '^MLB\d+$' THEN 'https://produto.mercadolivre.com.br/MLB-' || substr(a.anuncio_loja_id, 4) ELSE NULL::text END AS url_ml,
    CASE WHEN a.sku IS NULL THEN 'vinculo_quebrado'
         WHEN a.situacao = ANY (ARRAY[3,5]) THEN 'pausado'
         WHEN a.situacao = 1 THEN 'anunciado'
         WHEN a.situacao = 4 THEN 'encerrado'
         WHEN a.situacao = 2 THEN 'revisao'
         ELSE 'outro' END AS recorte,
    (a.sku IS NOT NULL AND pl.preco IS NOT NULL AND abs(a.preco - pl.preco) >= 0.01) AS preco_diferente,
    a.qtd_imagens, a.qtd_atributos, a.qtd_variacoes, a.produto_bling_id, a.visto_em,
    pl.preco AS preco_ml_sncf,
    (a.sku IS NOT NULL AND pl.preco IS NULL) AS sem_preco_ml
   FROM bling_anuncio a
     LEFT JOIN bling_anuncio_situacao_dim d ON d.codigo = a.situacao
     LEFT JOIN LATERAL (SELECT s.nome_comercial, s.preco_varejo FROM sncf_produtos s WHERE s.sku = a.sku ORDER BY s.ativo DESC LIMIT 1) p ON true
     LEFT JOIN public.produto_loja pl ON pl.sku = a.sku AND pl.loja = 'ml'
  WHERE a.sumiu_em IS NULL;

CREATE OR REPLACE VIEW public.vw_fila_ml_preco_diferente WITH (security_invoker = true) AS
SELECT id, sku, cod_cadastro, nome_comercial, titulo, anuncio_loja_id, url_ml, preco, preco_varejo, diferenca_preco, visto_em, true AS exige_acao_nossa, preco_ml_sncf
FROM public.vw_ml_anuncio_gestao WHERE preco_diferente ORDER BY abs(diferenca_preco) DESC;

DO $mig$
DECLARE
  v text := rtrim(pg_get_viewdef('public.vw_conciliacao_fila_todas'::regclass), E' \n;');
  velho text := $a$'Varejo R$ '::text || COALESCE(replace(to_char(a.preco_varejo, 'FM999990.00'::text), '.'::text, ','::text), '—'::text)$a$;
  novo text := $a$'Preço ML (SNCF) R$ '::text || COALESCE(replace(to_char(a.preco_ml_sncf, 'FM999990.00'::text), '.'::text, ','::text), '—'::text)$a$;
BEGIN
  IF position(velho in v) = 0 THEN RAISE EXCEPTION 'vw_conciliacao_fila_todas: texto do ramo ml_preco_diferente não encontrado'; END IF;
  v := replace(v, velho, novo);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_conciliacao_fila_todas WITH (security_invoker = true) AS ' || v;
END $mig$;

UPDATE public.divergencia_regra SET
  nome = 'Preço do anúncio difere do preço ML do SNCF',
  consequencia = 'O cliente do Mercado Livre paga um preço diferente do preço ML definido no SNCF para o produto.',
  o_que_fazer = 'Marcar a célula de preço em Destinos › Mercado Livre e gerar a planilha para o Mercado Livre (ou corrigir o preço ML no SNCF).'
WHERE slug = 'ml_preco_diferente';
UPDATE public.tarefas_filas SET nome = 'ML — preço do anúncio diferente do preço ML do SNCF',
  descricao = 'Anúncio do Mercado Livre com preço diferente do preço ML definido no SNCF (produto_loja).'
WHERE chave = 'ml_preco_diferente';

-- Mesa: "Preço ML (SNCF)".
DO $mig$
DECLARE
  f text := pg_get_functiondef('public.fn_mesa_produto(jsonb)'::regprocedure);
  velho text := 'ml.ml_fotos, ml.ml_visto_em, ml.ml_url
          from _mesa_base m';
  novo text := 'ml.ml_fotos, ml.ml_visto_em, ml.ml_url,
                 (select pl.preco from produto_loja pl where pl.sku = m.sku and pl.loja = ''ml'') as ml_preco_sncf
          from _mesa_base m';
BEGIN
  IF position(velho in f) = 0 THEN RAISE EXCEPTION 'fn_mesa_produto: trecho do select ML não encontrado'; END IF;
  EXECUTE replace(f, velho, novo);
END $mig$;