SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE
  d text;
BEGIN
  d := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);

  IF position('v_centro uuid; v_invalidos text[]; v_json jsonb := ''[]''::jsonb; v_bruto numeric := 0; v_it jsonb; v_preco numeric; v_desc text;' in d) = 0 THEN
    RAISE EXCEPTION 'fn_vd_calcular: declaração de variáveis esperada não encontrada';
  END IF;
  d := replace(d,
    'v_centro uuid; v_invalidos text[]; v_json jsonb := ''[]''::jsonb; v_bruto numeric := 0; v_it jsonb; v_preco numeric; v_desc text;',
    'v_centro uuid; v_invalidos text[]; v_json jsonb := ''[]''::jsonb; v_bruto numeric := 0; v_it jsonb; v_preco numeric; v_desc text;' || E'\n' ||
    '  v_skus text[]; v_disp jsonb; v_disp_sc jsonb;');

  IF position('  FOR v_it IN SELECT * FROM jsonb_array_elements(p_itens) LOOP' in d) = 0 THEN
    RAISE EXCEPTION 'fn_vd_calcular: loop de itens esperado não encontrado';
  END IF;
  d := replace(d,
    '  FOR v_it IN SELECT * FROM jsonb_array_elements(p_itens) LOOP',
    '  SELECT array_agg(DISTINCT x.sku) INTO v_skus FROM jsonb_to_recordset(p_itens) x(sku text);' || E'\n' ||
    '  SELECT coalesce(jsonb_object_agg(sku, disponivel), ''{}'') INTO v_disp' || E'\n' ||
    '    FROM vw_estoque_centro WHERE centro_id = v_centro AND sku = ANY(v_skus);' || E'\n\n' ||
    '  FOR v_it IN SELECT * FROM jsonb_array_elements(p_itens) LOOP');

  IF position('coalesce((SELECT disponivel FROM vw_estoque_centro WHERE centro_id = v_centro AND sku = v_it->>''sku''), 0)' in d) = 0 THEN
    RAISE EXCEPTION 'fn_vd_calcular: saldo do CD esperado não encontrado';
  END IF;
  d := replace(d,
    'coalesce((SELECT disponivel FROM vw_estoque_centro WHERE centro_id = v_centro AND sku = v_it->>''sku''), 0)',
    'coalesce((v_disp->>(v_it->>''sku''))::numeric, 0)');

  IF d !~ 'coalesce\(\(SELECT sum\(x\.disponivel\).*?poder_de_terceiro\), 0\)' THEN
    RAISE EXCEPTION 'fn_vd_calcular: saldo da XPM SC esperado não encontrado';
  END IF;
  d := regexp_replace(d,
    'coalesce\(\(SELECT sum\(x\.disponivel\).*?poder_de_terceiro\), 0\)',
    'coalesce((v_disp_sc->>(v_it->>''sku''))::numeric, 0)');

  IF position('IF v_centro_tipo = ''armazem'' AND NOT v_xpm AND coalesce((v_disp_sc->>(v_it->>''sku''))::numeric, 0)' in d) = 0 THEN
    RAISE EXCEPTION 'fn_vd_calcular: condição da XPM SC não encontrada após substituição';
  END IF;
  d := replace(d,
    'IF v_centro_tipo = ''armazem'' AND NOT v_xpm AND coalesce((v_disp_sc->>(v_it->>''sku''))::numeric, 0)',
    'IF v_centro_tipo = ''armazem'' AND NOT v_xpm AND v_disp_sc IS NULL THEN' || E'\n' ||
    '        SELECT coalesce(jsonb_object_agg(x.sku, x.disponivel), ''{}'') INTO v_disp_sc' || E'\n' ||
    '          FROM vw_estoque_centro x JOIN centro_distribuicao c ON c.id = x.centro_id' || E'\n' ||
    '          JOIN centro_canal cc ON cc.centro_codigo = c.codigo AND cc.canal = ''B2C'' AND cc.habilitado' || E'\n' ||
    '          WHERE x.sku = ANY(v_skus) AND c.ativo AND c.vende AND c.tipo = ''armazem'' AND c.poder_de_terceiro' || E'\n' ||
    '          GROUP BY x.sku;' || E'\n' ||
    '      END IF;' || E'\n' ||
    '      IF v_centro_tipo = ''armazem'' AND NOT v_xpm AND coalesce((v_disp_sc->>(v_it->>''sku''))::numeric, 0)');

  IF position('coalesce((SELECT disponivel FROM vw_estoque_centro' in d) > 0
    OR position('SELECT sum(x.disponivel) FROM vw_estoque_centro' in d) > 0 THEN
    RAISE EXCEPTION 'fn_vd_calcular: substituição cirúrgica incompleta';
  END IF;

  EXECUTE d;
END
$mig$;