-- FRETE-FETELY-PARAMETROS: preço ao cliente e custo estimado vêm do anel; plano B do SEDEX inalterado.
-- Altera o A1 só durante o teste e devolve para 20 no fim.
DO $t$
DECLARE v_sku text; v_cot jsonb; v_ff jsonb; v_sedex jsonb; v_calc jsonb; v_a1 uuid; v_ok boolean;
BEGIN
  SELECT id INTO v_a1 FROM frete_fetely_anel WHERE codigo = 'A1';
  IF (SELECT preco_cliente FROM frete_fetely_anel WHERE id = v_a1) <> 20 THEN RAISE EXCEPTION 'FALHOU: A1 deveria começar em 20'; END IF;

  -- 1) setor 011 → A1 → R$ 20
  v_cot := vd_cotar_frete('01101000', '[]');
  SELECT o INTO v_ff FROM jsonb_array_elements(v_cot->'opcoes') o WHERE o->>'modalidade' = 'frete_fetely';
  IF (v_ff->>'preco')::numeric <> 20 OR (v_ff->>'anel_id')::uuid IS DISTINCT FROM v_a1 OR v_ff->>'faixa' NOT LIKE 'Anel 1 · até 10 km · setor 011%' THEN
    RAISE EXCEPTION 'FALHOU: cotação setor 011 = %', v_ff; END IF;

  -- 2) plano B do SEDEX inalterado (Capital SP até 3 kg = 20; demais = 30)
  SELECT o INTO v_sedex FROM jsonb_array_elements(v_cot->'opcoes') o WHERE o->>'modalidade' = 'correios_sedex';
  IF (v_sedex->>'preco')::numeric <> 20 OR v_sedex->>'faixa' <> 'Plano B · Capital SP até 3 kg' THEN RAISE EXCEPTION 'FALHOU: plano B SP = %', v_sedex; END IF;
  v_cot := vd_cotar_frete('20040000', '[]');
  SELECT o INTO v_sedex FROM jsonb_array_elements(v_cot->'opcoes') o WHERE o->>'modalidade' = 'correios_sedex';
  IF (v_sedex->>'preco')::numeric <> 30 OR v_sedex->>'faixa' <> 'Plano B · Demais' THEN RAISE EXCEPTION 'FALHOU: plano B demais = %', v_sedex; END IF;

  -- 3) CEP fora da Grande SP continua indisponível no Frete Fetely
  SELECT o INTO v_ff FROM jsonb_array_elements(v_cot->'opcoes') o WHERE o->>'modalidade' = 'frete_fetely';
  IF (v_ff->>'disponivel')::boolean OR v_ff->>'motivo' <> 'CEP fora da zona de entrega Fetely' THEN RAISE EXCEPTION 'FALHOU: CEP RJ = %', v_ff; END IF;

  -- 4) alterar preco_cliente do A1 para 22 reflete na cotação
  UPDATE frete_fetely_anel SET preco_cliente = 22 WHERE id = v_a1;
  v_cot := vd_cotar_frete('01101000', '[]');
  SELECT o INTO v_ff FROM jsonb_array_elements(v_cot->'opcoes') o WHERE o->>'modalidade' = 'frete_fetely';
  IF (v_ff->>'preco')::numeric <> 22 THEN RAISE EXCEPTION 'FALHOU: cotação após 22 = %', v_ff; END IF;

  -- 5) fn_vd_calcular: cobrado = preco_cliente (22), custo = custo_estimado (35)
  SELECT sku INTO v_sku FROM sncf_produtos WHERE ativo AND coalesce(preco_varejo,0) > 0 LIMIT 1;
  v_calc := fn_vd_calcular('{}'::jsonb, jsonb_build_array(jsonb_build_object('sku', v_sku, 'quantidade', 1)),
    jsonb_build_object('modo','frete_fetely','endereco', jsonb_build_object('cep','01101000')));
  IF (v_calc->>'frete_cobrado')::numeric <> 22 OR (v_calc->>'custo_frete')::numeric <> 35
     OR (v_calc->'endereco_entrega'->'frete'->>'anel_codigo') <> 'A1' THEN
    RAISE EXCEPTION 'FALHOU: fn_vd_calcular = cobrado % custo % frete %', v_calc->>'frete_cobrado', v_calc->>'custo_frete', v_calc->'endereco_entrega'->'frete'; END IF;

  -- 6) fora da zona continua recusado no cálculo
  v_ok := false;
  BEGIN
    PERFORM fn_vd_calcular('{}'::jsonb, jsonb_build_array(jsonb_build_object('sku', v_sku, 'quantidade', 1)),
      jsonb_build_object('modo','frete_fetely','endereco', jsonb_build_object('cep','20040000')));
  EXCEPTION WHEN sqlstate '22023' THEN v_ok := SQLERRM LIKE '%fora da zona de entrega Fetely%'; END;
  IF NOT v_ok THEN UPDATE frete_fetely_anel SET preco_cliente = 20 WHERE id = v_a1; RAISE EXCEPTION 'FALHOU: CEP RJ aceito no cálculo'; END IF;

  -- 7) banco protege estado
  v_ok := false;
  BEGIN UPDATE frete_vd_tabela SET anel_id = NULL WHERE modalidade = 'frete_fetely' AND cep_ini = 1100000;
  EXCEPTION WHEN check_violation THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHOU: setor sem anel aceito'; END IF;
  v_ok := false;
  BEGIN UPDATE frete_fetely_anel SET custo_estimado = -1 WHERE id = v_a1;
  EXCEPTION WHEN check_violation THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHOU: custo negativo aceito'; END IF;

  UPDATE frete_fetely_anel SET preco_cliente = 20 WHERE id = v_a1;
  IF (SELECT preco_cliente FROM frete_fetely_anel WHERE id = v_a1) <> 20 THEN RAISE EXCEPTION 'FALHOU: A1 não voltou para 20'; END IF;
  RAISE NOTICE 'frete_fetely_anel: OK';
END $t$;
