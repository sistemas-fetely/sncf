SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_vd_preco_sem_cobranca(p_calc jsonb, p_itens jsonb, p_pagamento text, p_bonif jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: regra unica de preco da Venda Direta sem cobranca (extraida de criar_pedido_venda_direta),
-- aplicada sobre o resultado de fn_vd_calcular na criacao e na edicao.
-- bonificacao: tabela com desconto_pct da natureza bonificacao, sem beneficio/desconto, frete absorvido.
-- conta_corrente_socio: preco_promocional do item (se informado) ou varejo, menos desconto_pct da natureza venda_socio.
DECLARE v_calc jsonb := p_calc; v_bonif_aut text := nullif(btrim(coalesce(p_bonif->>'autorizado_por','')),'');
  v_bonif_motivo text := coalesce(nullif(btrim(coalesce(p_bonif->>'motivo','')),''), 'brinde');
  v_bonif_obs text := nullif(btrim(coalesce(p_bonif->>'observacao','')),'');
  v_bonif_pct numeric; v_itens_b jsonb; v_bruto_b numeric; v_end jsonb;
  v_socio_pct numeric; v_itens_s jsonb; v_bruto_s numeric; v_end_s jsonb; v_promo_s jsonb;
  v_bonif boolean := (p_pagamento = 'bonificacao'); v_socio boolean := (p_pagamento = 'conta_corrente_socio');
BEGIN
  IF v_bonif THEN SELECT coalesce(desconto_pct,0) INTO v_bonif_pct FROM naturezas_operacao WHERE codigo = 'bonificacao' AND ativo; END IF;
  IF v_socio THEN SELECT coalesce(desconto_pct,0) INTO v_socio_pct FROM naturezas_operacao WHERE codigo = 'venda_socio' AND ativo; END IF;
  IF v_bonif THEN
    -- Mesma regra do B2B: preco de tabela com desconto_pct da natureza; sem beneficio/desconto comercial; frete absorvido.
    SELECT jsonb_agg(e || jsonb_build_object('valor_unitario', round((e->>'valor_unitario')::numeric * (1 - v_bonif_pct/100), 2)) ORDER BY o),
           sum(round((e->>'valor_unitario')::numeric * (1 - v_bonif_pct/100), 2) * (e->>'quantidade')::numeric)
      INTO v_itens_b, v_bruto_b
      FROM jsonb_array_elements(v_calc->'itens_json') WITH ORDINALITY AS t(e, o);
    v_end := (v_calc->'endereco_entrega') - 'desconto';
    IF v_end ? 'frete' THEN
      v_end := jsonb_set(v_end, '{frete}', (v_end->'frete') - 'beneficio' || jsonb_build_object('cobrado', 0, 'motivo', 'Bonificacao: frete absorvido pela Fetely'));
    END IF;
    v_end := v_end || jsonb_build_object('bonificacao', jsonb_build_object('autorizado_por', v_bonif_aut, 'motivo', v_bonif_motivo, 'desconto_pct', v_bonif_pct));
    v_calc := v_calc || jsonb_build_object('itens_json', v_itens_b, 'valor_itens', v_bruto_b, 'desconto_pedido', 0, 'frete_cobrado', 0,
      'valor_total', v_bruto_b, 'desconto_pct', NULL, 'endereco_entrega', v_end,
      'frete_tipo', CASE WHEN v_calc->>'modo' = 'retirada' THEN v_calc->>'frete_tipo' ELSE 'CIF_ABSORVIDO' END,
      'obs_beneficio', 'Bonificacao (' || v_bonif_motivo || ') aut. ' || v_bonif_aut || coalesce(' — ' || v_bonif_obs, ''));
  END IF;

  IF v_socio THEN
    -- CONTA-CORRENTE-SOCIO: base = preco_promocional do item (se informado) ou varejo; menos desconto_pct da natureza.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_calc->'itens_json') WITH ORDINALITY AS t(e, o)
                 JOIN jsonb_array_elements(p_itens) WITH ORDINALITY AS s(i, o2) ON o2 = o
                WHERE nullif(i->>'preco_promocional','') IS NOT NULL
                  AND ((i->>'preco_promocional')::numeric <= 0 OR (i->>'preco_promocional')::numeric > (e->>'valor_unitario')::numeric)) THEN
      RAISE EXCEPTION 'Preco promocional deve ser maior que zero e no maximo o preco de varejo.' USING ERRCODE='22023';
    END IF;
    SELECT jsonb_agg(e || jsonb_build_object('valor_unitario', round(coalesce(nullif(i->>'preco_promocional','')::numeric, (e->>'valor_unitario')::numeric) * (1 - v_socio_pct/100), 2)) ORDER BY o),
           sum(round(coalesce(nullif(i->>'preco_promocional','')::numeric, (e->>'valor_unitario')::numeric) * (1 - v_socio_pct/100), 2) * (e->>'quantidade')::numeric),
           jsonb_agg(jsonb_build_object('sku', e->>'sku', 'preco_varejo', (e->>'valor_unitario')::numeric, 'preco_promocional', (i->>'preco_promocional')::numeric) ORDER BY o)
             FILTER (WHERE nullif(i->>'preco_promocional','') IS NOT NULL)
      INTO v_itens_s, v_bruto_s, v_promo_s
      FROM jsonb_array_elements(v_calc->'itens_json') WITH ORDINALITY AS t(e, o)
      JOIN jsonb_array_elements(p_itens) WITH ORDINALITY AS s(i, o2) ON o2 = o;
    v_end_s := (v_calc->'endereco_entrega') - 'desconto';
    v_end_s := v_end_s || jsonb_build_object('socio', jsonb_strip_nulls(jsonb_build_object('desconto_pct', v_socio_pct, 'promocionais', v_promo_s)));
    v_calc := v_calc || jsonb_build_object('itens_json', v_itens_s, 'valor_itens', v_bruto_s, 'desconto_pedido', 0,
      'valor_total', v_bruto_s + coalesce((v_calc->>'frete_cobrado')::numeric, 0), 'desconto_pct', NULL, 'endereco_entrega', v_end_s,
      'obs_beneficio', 'Conta corrente socio: ' || v_socio_pct || '% sobre ' || CASE WHEN v_promo_s IS NULL THEN 'varejo' ELSE 'varejo/promocao' END);
  END IF;
  RETURN v_calc;
END $function$;

-- criar_pedido_venda_direta: troca cirurgica do bloco de preco bonificacao/socio pela funcao comum (resto da funcao intocado).
DO $mig$
DECLARE d text; i int; j int; fim text := '''varejo/promocao'' END);' || E'\n' || '  END IF;' || E'\n';
BEGIN
  d := pg_get_functiondef('public.criar_pedido_venda_direta'::regproc);
  i := strpos(d, '  IF v_bonif THEN' || E'\n' || '    -- Mesma regra do B2B');
  j := strpos(d, fim);
  IF i = 0 OR j = 0 OR j < i THEN RAISE EXCEPTION 'Bloco de preco bonificacao/socio nao encontrado em criar_pedido_venda_direta.'; END IF;
  d := overlay(d placing '  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: preco de bonificacao/socio na funcao comum (criacao e edicao).' || E'\n' ||
    '  IF v_bonif OR v_socio THEN' || E'\n' ||
    '    v_calc := public.fn_vd_preco_sem_cobranca(v_calc, p_itens, p_pagamento,' || E'\n' ||
    '      jsonb_build_object(''autorizado_por'', v_bonif_aut, ''motivo'', v_bonif_motivo, ''observacao'', v_bonif_obs));' || E'\n' ||
    '  END IF;' || E'\n'
    from i for (j + length(fim)) - i);
  EXECUTE d;
END $mig$;

-- vd_editar_pedido: bonificacao/socio mantem o preco sem cobranca (troca cirurgica; resto intocado).
DO $mig$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.vd_editar_pedido'::regproc);
  IF strpos(d, '  v_calc := public.fn_vd_calcular(coalesce(v_cli, ''{}''::jsonb), p_itens, p_entrega);
') = 0 OR strpos(d, '  v_perm jsonb; v_sit text;') = 0 THEN
    RAISE EXCEPTION 'Trechos de vd_editar_pedido nao encontrados.'; END IF;
  d := replace(d, '  v_perm jsonb; v_sit text;', '  v_regra text; v_itens_ef jsonb; v_perm jsonb; v_sit text;');
  d := replace(d, '  v_calc := public.fn_vd_calcular(coalesce(v_cli, ''{}''::jsonb), p_itens, p_entrega);
', '  v_calc := public.fn_vd_calcular(coalesce(v_cli, ''{}''::jsonb), p_itens, p_entrega);
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: bonificacao/socio mantem o preco sem cobranca (mesma funcao da criacao).
  SELECT r.codigo INTO v_regra FROM pedidos p JOIN regras_pagamento_pedido r ON r.id = p.regra_pagamento_id WHERE p.id = v.id;
  IF v_regra IN (''bonificacao'',''conta_corrente_socio'') THEN
    -- socio: item sem preco_promocional herda o promocional ja gravado no pedido
    SELECT coalesce(jsonb_agg(CASE WHEN nullif(i->>''preco_promocional'','''') IS NULL AND pr.promo IS NOT NULL
                                   THEN i || jsonb_build_object(''preco_promocional'', pr.promo) ELSE i END ORDER BY o), ''[]''::jsonb)
      INTO v_itens_ef
      FROM jsonb_array_elements(p_itens) WITH ORDINALITY t(i, o)
      LEFT JOIN LATERAL (SELECT (x->>''preco_promocional'')::numeric promo FROM jsonb_array_elements(coalesce(v.endereco_entrega->''socio''->''promocionais'',''[]''::jsonb)) x
                          WHERE x->>''sku'' = i->>''sku'' LIMIT 1) pr ON v_regra = ''conta_corrente_socio'';
    v_calc := public.fn_vd_preco_sem_cobranca(v_calc, v_itens_ef, v_regra,
      jsonb_build_object(''autorizado_por'', v.endereco_entrega->''bonificacao''->>''autorizado_por'',
                         ''motivo'', v.endereco_entrega->''bonificacao''->>''motivo'',
                         ''observacao'', substring(coalesce(v.observacao_pedido,'''') from ''aut\. [^—·]+ — ([^·]+)'')));
  END IF;
');
  EXECUTE d;
END $mig$;

REVOKE ALL ON FUNCTION public.fn_vd_preco_sem_cobranca(jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_vd_preco_sem_cobranca(jsonb, jsonb, text, jsonb) TO service_role;