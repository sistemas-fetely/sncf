SET LOCAL lock_timeout = '3s';
-- TIKTOK-IMPORT-FUSO (11/12/2026): a hora da planilha é hora de Brasília, qualquer que seja o TimeZone da sessão.
-- A função fixa TimeZone=UTC: to_timestamp devolve o relógio da planilha como UTC, ::timestamp tira o fuso, e AT TIME ZONE aplica Brasília.
CREATE OR REPLACE FUNCTION public.fn_tiktok_ts(p text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE s text := nullif(btrim(coalesce(p,'')),''); BEGIN
  IF s IS NULL OR s IN ('/','-') THEN RETURN NULL; END IF;
  IF s ~ '^\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2}$' THEN RETURN to_timestamp(s,'DD/MM/YYYY HH24:MI:SS')::timestamp AT TIME ZONE 'America/Sao_Paulo'; END IF; -- devoluções: dd/mm/yyyy
  IF s ~ '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2} [AP]M$' THEN RETURN to_timestamp(s,'MM/DD/YYYY HH12:MI:SS AM')::timestamp AT TIME ZONE 'America/Sao_Paulo'; END IF; -- pedidos: mm/dd/yyyy AM/PM
  IF s ~ '^\d{4}/\d{2}/\d{2}( \d{2}:\d{2}:\d{2})?$' THEN RETURN to_timestamp(s,'YYYY/MM/DD HH24:MI:SS')::timestamp AT TIME ZONE 'America/Sao_Paulo'; END IF; -- financeiro: yyyy/mm/dd
  RETURN s::timestamptz;
EXCEPTION WHEN OTHERS THEN RETURN NULL; END $function$;