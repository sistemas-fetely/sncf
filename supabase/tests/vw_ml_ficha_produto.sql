-- Conferência da Etapa 1 ML-PLANILHA. Rodar com psql; falha com erro se alguma regra quebrar.
SELECT categoria_path, count(*) FROM vw_ml_ficha_produto GROUP BY 1 ORDER BY 1;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM vw_ml_ficha_produto WHERE sem_categoria AND grupo IN (SELECT grupo FROM ml_categoria_map WHERE ativo)) THEN
    RAISE EXCEPTION 'produto de grupo mapeado sem categoria'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vw_ml_ficha_produto WHERE cod_cadastro='01001'
     AND valores @> '{"Tipo de produto":"Vela","Forma":"Número","Material":"Cera","Altura":"5","Cor":"Rosa","Modelo":"Frost Glow"}') THEN
    RAISE EXCEPTION '01001 com ficha divergente'; END IF;
END $$;
