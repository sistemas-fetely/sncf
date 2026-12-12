-- COMISSAO-REGUA-TAXA-FIXA: teste somente leitura contra a régua vigente.
DO $t$
DECLARE
  v_sku text;
  v_20 jsonb;
  v_12 jsonb;
BEGIN
  SELECT sku INTO v_sku FROM public.sncf_produtos WHERE linha = 'Lumier' ORDER BY sku LIMIT 1;
  IF v_sku IS NULL THEN RAISE EXCEPTION 'Fixture Lumier ausente'; END IF;

  v_20 := public.fn_comissao_estimar(
    jsonb_build_array(jsonb_build_object('sku', v_sku, 'valor_total', 100)), 20);
  IF (v_20 #>> '{linhas,0,pct_efetivo}')::numeric <> 5
     OR (v_20 #>> '{linhas,0,comissao}')::numeric <> 4
     OR (v_20 #>> '{faixa,taxa_fixa_pct}')::numeric <> 5 THEN
    RAISE EXCEPTION 'Lumier com 20%% deveria dar 5%% e R$ 4,00: %', v_20;
  END IF;

  SELECT sku INTO v_sku FROM public.sncf_produtos WHERE linha = 'Célébrée' ORDER BY sku LIMIT 1;
  IF v_sku IS NULL THEN RAISE EXCEPTION 'Fixture Célébrée ausente'; END IF;
  v_20 := public.fn_comissao_estimar(
    jsonb_build_array(jsonb_build_object('sku', v_sku, 'valor_total', 100)), 20);
  IF (v_20 #>> '{linhas,0,pct_efetivo}')::numeric <> 5 THEN
    RAISE EXCEPTION 'Célébrée com 20%% também deveria dar 5%%: %', v_20;
  END IF;

  SELECT sku INTO v_sku FROM public.sncf_produtos WHERE linha = 'Lumier' ORDER BY sku LIMIT 1;
  v_12 := public.fn_comissao_estimar(
    jsonb_build_array(jsonb_build_object('sku', v_sku, 'valor_total', 100)), 12);
  IF (v_12 #>> '{linhas,0,pct_efetivo}')::numeric <> 7
     OR (v_12 #>> '{linhas,0,comissao}')::numeric <> 6.16
     OR (v_12 #>> '{faixa,taxa_fixa_pct}') IS NOT NULL THEN
    RAISE EXCEPTION 'Lumier com 12%% deveria dar 7%% e R$ 6,16: %', v_12;
  END IF;
END $t$;
