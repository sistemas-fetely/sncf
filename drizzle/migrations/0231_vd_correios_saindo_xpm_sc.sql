SET LOCAL lock_timeout = '3s';

-- Regra unica: servico Correios aceito saindo da XPM SC (ativo, de venda, nao expresso).
CREATE OR REPLACE FUNCTION public.fn_vd_correios_sc_servico(p_servico text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $f$
DECLARE v_cod text;
BEGIN
  SELECT s.codigo_servico INTO v_cod FROM correios_servico_codigo s
   WHERE upper(s.servico) = upper(btrim(coalesce(p_servico,''))) AND s.ativo AND NOT coalesce(s.expresso,false)
   ORDER BY s.ordem LIMIT 1;
  IF v_cod IS NULL THEN
    RAISE EXCEPTION 'Correios % nao disponivel saindo da XPM SC (so servicos ativos nao expressos).', coalesce(nullif(btrim(p_servico),''),'(vazio)') USING ERRCODE='22023';
  END IF;
  RETURN v_cod;
END $f$;
REVOKE ALL ON FUNCTION public.fn_vd_correios_sc_servico(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_correios_sc_servico(text) TO authenticated, service_role;

DO $do$
DECLARE d text; a text; b text;
BEGIN
  -- fn_vd_calcular
  d := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);
  a := E'  ELSIF v_modo = ''transportadora'' THEN\n    v_cotx := public.fn_vd_cotar_transportadora(';
  b := E'  ELSIF v_modo = ''transportadora'' AND v_xpm AND nullif(btrim(coalesce(p_entrega->>''servico'','''')),'''') IS NOT NULL THEN\n'
    || E'    -- VD-SC-CORREIOS (07/12/2026): Correios saindo da XPM SC exige cotacao viva da XPM SC (sem plano B, sem gratis automatico).\n'
    || E'    v_codigo := public.fn_vd_correios_sc_servico(p_entrega->>''servico'');\n'
    || E'    v_tr := nullif(p_entrega->>''transportadora_id'','''')::uuid;\n'
    || E'    IF v_tr IS NULL OR NOT EXISTS (SELECT 1 FROM transp_cotacao_api a WHERE a.codigo = ''correios'' AND a.ativo AND a.transportadora_id = v_tr) THEN\n'
    || E'      RAISE EXCEPTION ''Correios saindo da XPM SC: transportadora informada nao e os Correios.'' USING ERRCODE=''22023''; END IF;\n'
    || E'    IF v_cot_id IS NULL THEN RAISE EXCEPTION ''Correios % exige cotacao valida saindo da XPM SC — cote de novo.'', upper(p_entrega->>''servico'') USING ERRCODE=''22023''; END IF;\n'
    || E'    SELECT * INTO v_cot FROM frete_cotacao WHERE id = v_cot_id;\n'
    || E'    IF v_cot.id IS NULL OR v_cot.valida_ate < now() THEN RAISE EXCEPTION ''Correios % exige cotacao valida saindo da XPM SC — cote de novo.'', upper(p_entrega->>''servico'') USING ERRCODE=''22023''; END IF;\n'
    || E'    IF v_cot.cep_destino <> v_end->>''cep'' THEN RAISE EXCEPTION ''Cotacao feita para outro CEP — cote de novo.'' USING ERRCODE=''22023''; END IF;\n'
    || E'    IF v_cot.cep_origem <> (SELECT regexp_replace(coalesce(cep,''''),''\\D'','''',''g'') FROM centro_distribuicao WHERE id = v_centro) THEN\n'
    || E'      RAISE EXCEPTION ''Cotacao Correios nao foi feita saindo da XPM SC — cote de novo.'' USING ERRCODE=''22023''; END IF;\n'
    || E'    v_prep := public.fn_frete_preparar_cotacao(p_itens);\n'
    || E'    IF coalesce(v_cot.itens_hash,'''') <> v_prep->>''itens_hash'' THEN RAISE EXCEPTION ''Os itens mudaram depois da cotacao — cote de novo.'' USING ERRCODE=''22023''; END IF;\n'
    || E'    SELECT (c->>''preco'')::numeric, nullif(c->>''prazo_dias'','''')::int, nullif(c->>''data_prevista'','''') INTO v_custo, v_prazo, v_data_prev\n'
    || E'      FROM jsonb_array_elements(v_cot.cotacoes) c WHERE c->>''codigo'' = v_codigo;\n'
    || E'    IF v_custo IS NULL THEN RAISE EXCEPTION ''Cotacao sem preco para Correios % — cote de novo.'', upper(p_entrega->>''servico'') USING ERRCODE=''22023''; END IF;\n'
    || E'    v_fonte := ''correios_api''; v_frete_cobrado := v_custo;\n'
    || E'    v_frete_info := jsonb_build_object(''transportadora_id'', v_tr, ''transportadora_nome'', ''Correios'', ''servico_correios'', upper(btrim(p_entrega->>''servico'')),\n'
    || E'      ''codigo_servico'', v_codigo, ''cotacao_id'', v_cot_id, ''prazo_dias'', v_prazo, ''data_prevista'', v_data_prev, ''expresso'', false,\n'
    || E'      ''peso_g'', v_cot.peso_g, ''peso_incompleto'', (v_prep->>''peso_incompleto'')::boolean);\n'
    || E'    v_end := v_end || jsonb_build_object(''transportadora_id'', v_tr, ''servico'', upper(btrim(p_entrega->>''servico'')));\n'
    || a;
  IF position(a in d) = 0 THEN RAISE EXCEPTION 'trecho transportadora nao encontrado em fn_vd_calcular'; END IF;
  d := replace(d, a, b);
  EXECUTE d;

  -- vd_trocar_cd: servico Correios validado pela mesma regra
  d := pg_get_functiondef('public.vd_trocar_cd(uuid,text,text,uuid,text,numeric,text)'::regprocedure);
  a := E'    IF nullif(btrim(coalesce(p_servico,'''')),'''') IS NOT NULL THEN v_end := v_end || jsonb_build_object(''servico'', btrim(p_servico)); END IF;';
  b := E'    IF nullif(btrim(coalesce(p_servico,'''')),'''') IS NOT NULL THEN PERFORM public.fn_vd_correios_sc_servico(p_servico); v_end := v_end || jsonb_build_object(''servico'', upper(btrim(p_servico))); END IF;';
  IF position(a in d) = 0 THEN RAISE EXCEPTION 'trecho servico nao encontrado em vd_trocar_cd'; END IF;
  EXECUTE replace(d, a, b);
END $do$;