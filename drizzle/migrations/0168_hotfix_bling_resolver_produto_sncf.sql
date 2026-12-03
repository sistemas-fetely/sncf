SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
DO $hotfix$
DECLARE
  v_def text;
  v_anchor text := $anchor$  if v_id is null then
    select k.bling_id, k.sku, 'sku' into v_id, v_sku, v_como$anchor$;
  v_new text := $new$  if v_id is null then
    select k.bling_id, p.sku, 'produto_sncf' into v_id, v_sku, v_como
      from sncf_produtos p
      join lateral (select kk.* from bling_card_canonico kk where upper(kk.sku) = upper(p.codigo_externo) limit 1) k on true
     where upper(p.sku) = upper(v_cod) or upper(p.codigo_externo) = upper(v_cod)
     limit 1;
  end if;

$new$;
  v_before bigint;
  v_after bigint;
  v_result jsonb;
BEGIN
  SELECT pg_get_functiondef('public.fn_bling_resolver_produto(text)'::regprocedure) INTO v_def;
  IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
    RAISE EXCEPTION 'Hotfix recusado: esperado exatamente um degrau sku na definição atual';
  END IF;
  IF strpos(v_def, '''produto_sncf''') > 0 THEN
    RAISE EXCEPTION 'Hotfix recusado: degrau produto_sncf já existe';
  END IF;
  SELECT count(*) INTO v_before FROM public.sncf_produtos p
   WHERE p.ativo AND NOT ((public.fn_bling_resolver_produto(p.sku)->>'ok')::boolean);
  EXECUTE replace(v_def, v_anchor, v_new || v_anchor);
  SELECT count(*) INTO v_after FROM public.sncf_produtos p
   WHERE p.ativo AND NOT ((public.fn_bling_resolver_produto(p.sku)->>'ok')::boolean);
  v_result := public.fn_bling_resolver_produto('CUPRSD.LG.M.5');
  IF v_after > 3 THEN
    RAISE EXCEPTION 'Prova falhou: % produtos ativos não resolvem (limite 3)', v_after;
  END IF;
  IF (v_result->>'ok')::boolean IS DISTINCT FROM true OR (v_result->>'bling_id') IS DISTINCT FROM '16660212785' THEN
    RAISE EXCEPTION 'Prova falhou para CUPRSD.LG.M.5: %', v_result;
  END IF;
  RAISE NOTICE 'PROVA: falhas_antes=%, falhas_depois=%, CUPRSD.LG.M.5=%', v_before, v_after, v_result;
END
$hotfix$;