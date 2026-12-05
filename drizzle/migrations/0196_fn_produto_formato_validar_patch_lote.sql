SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_produto_formato_validar_patch_lote(p_itens jsonb)
 RETURNS TABLE(cod_cadastro text, campo text, valor text, regra text, motivo text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- Lote da fn_produto_formato_validar_patch: {cod: {campo: valor}} → violações só dos campos do patch.
DECLARE v_faltante text;
BEGIN
  SELECT i.key INTO v_faltante FROM jsonb_each(coalesce(p_itens, '{}'::jsonb)) i
    WHERE NOT EXISTS (SELECT 1 FROM sncf_produtos s WHERE s.cod_cadastro = i.key) LIMIT 1;
  IF v_faltante IS NOT NULL THEN RAISE EXCEPTION 'FAIL-LOUD: produto % não encontrado', v_faltante; END IF;
  RETURN QUERY
  SELECT i.key, v.campo, v.valor, v.regra, v.motivo
  FROM jsonb_each(coalesce(p_itens, '{}'::jsonb)) i
  JOIN sncf_produtos s ON s.cod_cadastro = i.key
  CROSS JOIN LATERAL fn_produto_formato_violacoes(
    jsonb_populate_record(s, to_jsonb(s) || coalesce(i.value, '{}'::jsonb))) v
  WHERE v.campo IN (SELECT jsonb_object_keys(coalesce(i.value, '{}'::jsonb)))
     OR (v.regra = 'numero_positivo' AND v.motivo LIKE 'maior que %' AND coalesce(i.value, '{}'::jsonb) ?| array['preco_atacado','preco_varejo']);
END $function$;
REVOKE ALL ON FUNCTION public.fn_produto_formato_validar_patch_lote(jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_produto_formato_validar_patch_lote(jsonb) TO service_role;