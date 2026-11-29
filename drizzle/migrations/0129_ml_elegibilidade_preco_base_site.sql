SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.vw_ml_sem_anuncio WITH (security_invoker = true) AS
SELECT
  f.sku AS id,
  f.sku,
  f.cod_cadastro,
  p.nome_comercial,
  p.preco_varejo,
  true AS exige_acao_nossa,
  p.atualizado_em AS desde,
  f.categoria_path,
  f.valores
FROM public.vw_ml_ficha_produto f
JOIN public.sncf_produtos p ON p.sku = f.sku AND p.ativo
WHERE f.sku IS NOT NULL
  AND f.categoria_path IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.bling_anuncio a
    WHERE a.sumiu_em IS NULL AND a.sku = f.sku
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.ml_anuncio_planilha a
    WHERE a.sku = f.sku
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.ml_ficha_planilha a
    WHERE a.sku = f.sku
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.produto_kit k
    WHERE k.sku = f.sku AND k.ativo
  );

CREATE OR REPLACE VIEW public.vw_preco_canal WITH (security_invoker = true) AS
WITH canal AS (
  SELECT c.slug, c.percentual, c.base
  FROM public.fop_preco_canal_parametro c
  WHERE c.ativo AND c.base IN ('varejo', 'site')
), anuncio AS (
  SELECT
    a.cod_cadastro,
    count(*) AS ml_anuncios_ativos,
    count(*) FILTER (
      WHERE NOT EXISTS (
        SELECT 1
        FROM canal c
        WHERE (
          (c.base = 'site' AND (COALESCE(p.preco_site, 0) > 0 OR COALESCE(p.preco_varejo, 0) > 0))
          OR (c.base = 'varejo' AND COALESCE(p.preco_varejo, 0) > 0)
        )
          AND abs(a.preco - round(
            (CASE
              WHEN c.base = 'site' AND COALESCE(p.preco_site, 0) > 0 THEN p.preco_site
              ELSE p.preco_varejo
            END) * (1::numeric + c.percentual / 100.0), 2
          )) < 0.01
      )
    ) AS ml_anuncios_fora_faixa
  FROM public.bling_anuncio a
  JOIN public.sncf_produtos p ON p.cod_cadastro = a.cod_cadastro
  WHERE a.situacao IS DISTINCT FROM 4 AND a.sumiu_em IS NULL AND a.preco IS NOT NULL
  GROUP BY a.cod_cadastro
), base AS (
  SELECT
    p.cod_cadastro,
    p.sku,
    p.nome_comercial,
    p.colecao,
    p.grupo,
    p.cor_nome,
    p.fase_sncf,
    p.preco_custo,
    p.preco_atacado::numeric AS preco_atacado,
    p.preco_varejo,
    p.preco_site,
    p.atualizado_em,
    (
      SELECT jsonb_object_agg(
        c.slug,
        CASE
          WHEN c.base = 'site' AND COALESCE(p.preco_site, 0) > 0
            THEN round(p.preco_site * (1::numeric + c.percentual / 100.0), 2)
          WHEN c.base = 'site' AND COALESCE(p.preco_varejo, 0) > 0
            THEN round(p.preco_varejo * (1::numeric + c.percentual / 100.0), 2)
          WHEN c.base = 'varejo' AND COALESCE(p.preco_varejo, 0) > 0
            THEN round(p.preco_varejo * (1::numeric + c.percentual / 100.0), 2)
          ELSE NULL::numeric
        END
      )
      FROM canal c
    ) AS canais,
    COALESCE(an.ml_anuncios_ativos, 0::bigint) AS ml_anuncios_ativos,
    COALESCE(an.ml_anuncios_fora_faixa, 0::bigint) AS ml_anuncios_fora_faixa,
    p.fase_sncf = ANY (ARRAY['em_transito'::text, 'operacional'::text]) AS exige_preco,
    (
      SELECT jsonb_object_agg(
        c.slug,
        CASE
          WHEN c.base = 'site' AND COALESCE(p.preco_site, 0) > 0 THEN 'site'::text
          WHEN c.base = 'site' AND COALESCE(p.preco_varejo, 0) > 0 THEN 'varejo_reserva'::text
          WHEN c.base = 'varejo' AND COALESCE(p.preco_varejo, 0) > 0 THEN 'varejo'::text
          ELSE NULL::text
        END
      )
      FROM canal c
    ) AS canais_base
  FROM public.sncf_produtos p
  LEFT JOIN anuncio an ON an.cod_cadastro = p.cod_cadastro
), flags AS (
  SELECT
    b.cod_cadastro,
    b.sku,
    b.nome_comercial,
    b.colecao,
    b.grupo,
    b.cor_nome,
    b.fase_sncf,
    b.preco_custo,
    b.preco_atacado,
    b.preco_varejo,
    b.preco_site,
    b.atualizado_em,
    b.canais,
    b.ml_anuncios_ativos,
    b.ml_anuncios_fora_faixa,
    b.exige_preco,
    b.canais_base,
    array_remove(ARRAY[
      CASE
        WHEN b.exige_preco AND (COALESCE(b.preco_atacado, 0) <= 0 OR COALESCE(b.preco_varejo, 0) <= 0) THEN 'preco_zero'::text
        ELSE NULL::text
      END,
      CASE
        WHEN b.exige_preco AND COALESCE(b.preco_custo, 0) <= 0 THEN 'sem_custo'::text
        ELSE NULL::text
      END,
      CASE
        WHEN b.ml_anuncios_fora_faixa > 0 THEN 'ml_fora_faixa'::text
        ELSE NULL::text
      END
    ], NULL::text) AS alertas
  FROM base b
)
SELECT
  cod_cadastro,
  sku,
  nome_comercial,
  colecao,
  grupo,
  cor_nome,
  fase_sncf,
  preco_custo,
  preco_atacado,
  preco_varejo,
  preco_site,
  canais,
  ml_anuncios_ativos,
  ml_anuncios_fora_faixa,
  alertas,
  COALESCE(array_length(alertas, 1), 0) AS qtd_alertas,
  EXISTS (
    SELECT 1
    FROM public.preco_regra_validacao r
    WHERE r.ativo AND r.severidade = 'critico' AND r.slug = ANY (f.alertas)
  ) AS tem_critico,
  atualizado_em,
  canais_base
FROM flags f;