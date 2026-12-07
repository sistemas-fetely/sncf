SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text;
  a text := E'SELECT coalesce(jsonb_object_agg(x.sku, x.disponivel), ''{}'') INTO v_disp_sc\n          FROM vw_estoque_centro x JOIN centro_distribuicao c ON c.id = x.centro_id\n          JOIN centro_canal cc ON cc.centro_codigo = c.codigo AND cc.canal = ''B2C'' AND cc.habilitado\n          WHERE x.sku = ANY(v_skus) AND c.ativo AND c.vende AND c.tipo = ''armazem'' AND c.poder_de_terceiro\n          GROUP BY x.sku;';
  b text := E'SELECT coalesce(jsonb_object_agg(s.sku, s.tot), ''{}'') INTO v_disp_sc FROM (SELECT x.sku, sum(x.disponivel) tot FROM vw_estoque_centro x JOIN centro_distribuicao c ON c.id = x.centro_id JOIN centro_canal cc ON cc.centro_codigo = c.codigo AND cc.canal = ''B2C'' AND cc.habilitado WHERE x.sku = ANY(v_skus) AND c.ativo AND c.vende AND c.tipo = ''armazem'' AND c.poder_de_terceiro GROUP BY x.sku) s;';
BEGIN
  d := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);
  IF position(a in d) = 0 THEN RAISE EXCEPTION 'trecho do saldo SC nao encontrado'; END IF;
  EXECUTE replace(d, a, b);
END $do$;