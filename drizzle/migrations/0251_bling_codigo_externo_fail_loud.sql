SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_produto_codigo_externo(p_sku text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path TO 'public'
AS $function$
DECLARE
  v_codigo text;
BEGIN
  SELECT nullif(btrim(s.codigo_externo), '')
    INTO v_codigo
  FROM public.sncf_produtos s
  WHERE s.sku = btrim(p_sku)
     OR (s.codigo_externo IS NOT NULL AND upper(s.codigo_externo) = upper(btrim(p_sku)))
  ORDER BY (s.sku = btrim(p_sku)) DESC, s.sku
  LIMIT 1;

  IF v_codigo IS NULL THEN
    RAISE EXCEPTION 'SKU % sem codigo_externo — item recusado', coalesce(nullif(btrim(p_sku), ''), '(vazio)');
  END IF;
  RETURN v_codigo;
END;
$function$;