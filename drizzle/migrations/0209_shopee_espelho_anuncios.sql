SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_shopee_anuncio_novo_conferir()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE n integer := 0; g record; novos jsonb;
BEGIN
  -- Mesma lógica de fn_ml_anuncio_novo_conferir, lendo os anúncios Shopee (SPE) do espelho.
  FOR g IN SELECT id, itens, gerado_em FROM shopee_anuncio_novo_geracao WHERE anunciado_em IS NULL LOOP
    SELECT jsonb_agg(CASE WHEN i ? 'anuncios' AND jsonb_array_length(i->'anuncios') > 0 THEN i ELSE
      i || jsonb_build_object('anuncios', coalesce((SELECT jsonb_agg(DISTINCT b.anuncio_loja_id) FROM bling_anuncio b
        WHERE b.marketplace_codigo = 'SPE'
          AND (b.sku IN (i->>'sku_interno', i->>'sku') OR b.cod_cadastro = i->>'cod_cadastro'
               OR EXISTS (SELECT 1 FROM sncf_produtos p WHERE (p.sku = i->>'sku_interno' OR p.codigo_externo = i->>'sku_interno') AND b.sku IN (p.sku, p.codigo_externo)))
          AND b.anuncio_loja_id IS NOT NULL AND b.sumiu_em IS NULL AND b.criado_em >= g.gerado_em - interval '1 hour'), '[]'::jsonb)) END)
      INTO novos FROM jsonb_array_elements(g.itens) i;
    UPDATE shopee_anuncio_novo_geracao SET itens = coalesce(novos, '[]'::jsonb),
      anunciado_em = CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(novos,'[]'::jsonb)) x WHERE jsonb_array_length(coalesce(x->'anuncios','[]'::jsonb)) = 0) THEN now() END
    WHERE id = g.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE EXECUTE ON FUNCTION public.fn_shopee_anuncio_novo_conferir() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_shopee_anuncio_novo_conferir() TO service_role;

-- Preço esperado na Shopee: produto_loja shopee; senão ML Clássico (mesma regra do gerador).
CREATE OR REPLACE VIEW public.vw_shopee_preco_esperado WITH (security_invoker = on) AS
WITH pr AS MATERIALIZED (SELECT v.sku, (v.canais->>'ml_classico')::numeric AS classico FROM vw_preco_canal v)
SELECT p.sku, p.cod_cadastro, coalesce(pl.preco, pr.classico) AS preco_esperado,
  CASE WHEN pl.preco IS NOT NULL THEN 'shopee' WHEN pr.classico IS NOT NULL THEN 'ml_classico' END AS preco_origem
FROM sncf_produtos p
LEFT JOIN produto_loja pl ON pl.sku = p.sku AND pl.loja = 'shopee'
LEFT JOIN pr ON pr.sku = p.sku;
GRANT SELECT ON public.vw_shopee_preco_esperado TO authenticated;

CREATE OR REPLACE VIEW public.vw_shopee_anuncio_espelho WITH (security_invoker = on) AS
SELECT a.id, a.anuncio_loja_id, a.titulo, a.situacao, a.preco, a.produto_bling_id, a.sku, a.cod_cadastro, a.visto_em,
  (a.situacao = 1) AS no_ar, (a.produto_bling_id IS NULL OR a.sku IS NULL) AS sem_vinculo,
  pe.preco_esperado, pe.preco_origem,
  (a.situacao = 1 AND pe.preco_esperado IS NOT NULL AND a.preco IS NOT NULL AND abs(a.preco - pe.preco_esperado) >= 0.01) AS preco_diferente
FROM bling_anuncio a
LEFT JOIN vw_shopee_preco_esperado pe ON pe.sku = a.sku
WHERE a.marketplace_codigo = 'SPE' AND a.sumiu_em IS NULL;
GRANT SELECT ON public.vw_shopee_anuncio_espelho TO authenticated;

-- Elegíveis = mesma regra do gerador: ativo, fora kit, fase com shopee_anuncio ativo/pausado, grupo mapeado.
CREATE OR REPLACE VIEW public.vw_shopee_elegivel_sem_anuncio WITH (security_invoker = on) AS
WITH el AS MATERIALIZED (
  SELECT p.sku, p.cod_cadastro, p.nome_comercial, p.colecao, p.grupo, p.codigo_externo
  FROM sncf_produtos p
  JOIN produto_fase_sncf_dim f ON f.slug = p.fase_sncf AND f.shopee_anuncio IN ('ativo','pausado')
  JOIN shopee_categoria_map c ON c.ativo AND lower(trim(c.grupo)) = lower(trim(p.grupo))
  WHERE p.ativo AND p.cod_cadastro IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM produto_kit k WHERE k.sku = p.sku AND k.ativo))
SELECT el.sku, el.cod_cadastro, el.nome_comercial, el.colecao, el.grupo
FROM el
WHERE NOT EXISTS (SELECT 1 FROM bling_anuncio a WHERE a.marketplace_codigo = 'SPE' AND a.sumiu_em IS NULL
  AND (a.sku IN (el.sku, el.codigo_externo) OR a.cod_cadastro = el.cod_cadastro));
GRANT SELECT ON public.vw_shopee_elegivel_sem_anuncio TO authenticated;