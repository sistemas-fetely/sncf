SET LOCAL lock_timeout = '3s';
CREATE TABLE public.ml_anuncio_novo_geracao (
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
CREATE INDEX ml_anuncio_novo_geracao_gerado_em_idx ON public.ml_anuncio_novo_geracao (gerado_em DESC);
GRANT SELECT ON public.ml_anuncio_novo_geracao TO authenticated;
GRANT ALL ON public.ml_anuncio_novo_geracao TO service_role;
ALTER TABLE public.ml_anuncio_novo_geracao ENABLE ROW LEVEL SECURITY;
CREATE POLICY ml_anuncio_novo_geracao_leitura ON public.ml_anuncio_novo_geracao FOR SELECT TO authenticated USING (true);

-- Depois do envio: o espelho do Bling vincula pelo SKU; cada item ganha os MLBs do SKU e a geração vira "anunciado".
CREATE OR REPLACE FUNCTION public.fn_ml_anuncio_novo_conferir()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer := 0; g record; novos jsonb;
BEGIN
  FOR g IN SELECT id, itens, gerado_em FROM ml_anuncio_novo_geracao WHERE anunciado_em IS NULL LOOP
    SELECT jsonb_agg(CASE WHEN i ? 'mlbs' AND jsonb_array_length(i->'mlbs') > 0 THEN i ELSE
      i || jsonb_build_object('mlbs', coalesce((SELECT jsonb_agg(DISTINCT b.anuncio_loja_id) FROM bling_anuncio b
        WHERE b.sku = i->>'sku' AND b.anuncio_loja_id IS NOT NULL AND b.sumiu_em IS NULL AND b.criado_em >= g.gerado_em - interval '1 hour'), '[]'::jsonb)) END)
      INTO novos FROM jsonb_array_elements(g.itens) i;
    UPDATE ml_anuncio_novo_geracao SET itens = coalesce(novos, '[]'::jsonb),
      anunciado_em = CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(novos,'[]'::jsonb)) x WHERE jsonb_array_length(coalesce(x->'mlbs','[]'::jsonb)) = 0) THEN now() END
    WHERE id = g.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.fn_ml_anuncio_novo_conferir() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ml_anuncio_novo_conferir() TO authenticated, service_role;