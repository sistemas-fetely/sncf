SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
DO $hotfix$
DECLARE
  v_name text;
  v_def text;
  v_old text := 'produtos.codigo AS sku';
  v_new text := 'coalesce((select sp.sku from public.sncf_produtos sp where upper(sp.codigo_externo) = upper(btrim(produtos.codigo)) limit 1), produtos.codigo) AS sku';
  v_columns_before jsonb;
  v_columns_after jsonb;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['vw_estoque_rede', 'vw_conciliacao_sku'] LOOP
    SELECT pg_get_viewdef(format('public.%I', v_name)::regclass, true) INTO v_def;
    SELECT jsonb_agg(jsonb_build_array(a.attname, a.atttypid, a.atttypmod, a.attcollation) ORDER BY a.attnum)
      INTO v_columns_before FROM pg_attribute a
     WHERE a.attrelid=format('public.%I', v_name)::regclass AND a.attnum>0 AND NOT a.attisdropped;
    IF (length(v_def)-length(replace(v_def,v_old,'')))/length(v_old) <> 1 THEN
      RAISE EXCEPTION 'Hotfix recusado em %: esperado um SELECT produtos.codigo AS sku', v_name;
    END IF;
    v_def := replace(v_def, v_old, v_new);
    IF v_name = 'vw_estoque_rede' THEN
      IF (length(v_def)-length(replace(v_def,'GROUP BY produtos.codigo','')))/length('GROUP BY produtos.codigo') <> 1 THEN
        RAISE EXCEPTION 'Hotfix recusado: agrupamento original do estoque não encontrado exatamente uma vez';
      END IF;
      -- GROUP BY 1 agrupa pela expressão traduzida do primeiro campo, incluindo seu fallback.
      v_def := replace(v_def,'GROUP BY produtos.codigo','GROUP BY 1');
    END IF;
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker=true) AS %s', v_name, v_def);
    SELECT jsonb_agg(jsonb_build_array(a.attname, a.atttypid, a.atttypmod, a.attcollation) ORDER BY a.attnum)
      INTO v_columns_after FROM pg_attribute a
     WHERE a.attrelid=format('public.%I', v_name)::regclass AND a.attnum>0 AND NOT a.attisdropped;
    IF v_columns_after IS DISTINCT FROM v_columns_before THEN
      RAISE EXCEPTION 'Hotfix recusado em %: colunas, ordem ou tipos foram alterados', v_name;
    END IF;
  END LOOP;
END
$hotfix$;