-- Run against the database (read-only). Fails if the SNCF-only Meli fields vanish from the product birth sheet
-- (the FOP mirror `dimensoes_produto` used to delete them as orphans) or if nome_comercial_ml is not porta 'sncf'.
DO $test$
DECLARE faltam text;
BEGIN
  SELECT string_agg(c, ', ') INTO faltam
    FROM unnest(ARRAY['nome_comercial_ml','agrupamento_meli','descricao_tecnica']) c
   WHERE NOT EXISTS (SELECT 1 FROM public.produto_ficha_nascimento f WHERE f.campo = c AND f.porta_escrita = 'sncf' AND f.importavel_planilha);
  IF faltam IS NOT NULL THEN RAISE EXCEPTION 'Ficha de nascimento sem campo SNCF/importável: %', faltam; END IF;
  IF (SELECT porta_escrita FROM public.produto_ficha_nascimento WHERE campo = 'nome_comercial_ml') IS DISTINCT FROM 'sncf' THEN
    RAISE EXCEPTION 'nome_comercial_ml deve ter porta_escrita sncf (o FOP não tem o campo)';
  END IF;
END
$test$;
