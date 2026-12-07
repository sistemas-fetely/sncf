-- VD-SC-CORREIOS: Correios saindo da XPM SC exige cotação válida; Frete Fetely segue proibido; serviço expresso recusado.
DO $t$
DECLARE v_sku text; v_tr uuid; v_ok boolean;
BEGIN
  SELECT sku INTO v_sku FROM sncf_produtos WHERE ativo AND coalesce(preco_varejo,0) > 0 LIMIT 1;
  SELECT transportadora_id INTO v_tr FROM transp_cotacao_api WHERE codigo = 'correios' AND ativo;
  BEGIN
    PERFORM fn_vd_calcular('{}'::jsonb, jsonb_build_array(jsonb_build_object('sku', v_sku, 'quantidade', 1)),
      jsonb_build_object('modo','transportadora','centro_codigo','XPM-SC','transportadora_id',v_tr,'servico','PAC',
        'endereco', jsonb_build_object('cep','01001000')));
    RAISE EXCEPTION 'FALHOU: Correios sem cotação foi aceito';
  EXCEPTION WHEN sqlstate '22023' THEN
    IF SQLERRM NOT LIKE '%exige cotacao valida saindo da XPM SC%' THEN RAISE EXCEPTION 'FALHOU: mensagem inesperada: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM fn_vd_calcular('{}'::jsonb, jsonb_build_array(jsonb_build_object('sku', v_sku, 'quantidade', 1)),
      jsonb_build_object('modo','frete_fetely','centro_codigo','XPM-SC','endereco', jsonb_build_object('cep','01001000')));
    RAISE EXCEPTION 'FALHOU: Frete Fetely saindo da XPM SC foi aceito';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
  v_ok := false;
  BEGIN PERFORM fn_vd_correios_sc_servico('SEDEX_HOJE'); EXCEPTION WHEN sqlstate '22023' THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHOU: serviço inexistente/expresso aceito'; END IF;
  PERFORM fn_vd_correios_sc_servico('PAC');
  IF pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure) LIKE '%correios_api%' THEN
    RAISE EXCEPTION 'FALHOU: frete Correios SC deve gravar fonte api';
  END IF;
END $t$;
