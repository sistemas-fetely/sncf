-- TIKTOK-IMPORT-FUSO: a hora da planilha é hora de Brasília em qualquer TimeZone de sessão.
BEGIN;
DO $$
DECLARE r timestamptz[]; tz text;
BEGIN
  FOREACH tz IN ARRAY array['UTC','America/Sao_Paulo','Asia/Tokyo'] LOOP
    PERFORM set_config('TimeZone', tz, true);
    IF public.fn_tiktok_ts('12/09/2026 3:22:21 PM') <> '2026-12-09 18:22:21+00' THEN RAISE EXCEPTION 'pedidos (%)', tz; END IF;
    IF public.fn_tiktok_ts('09/12/2026 15:22:21') <> '2026-12-09 18:22:21+00' THEN RAISE EXCEPTION 'devoluções (%)', tz; END IF;
    IF public.fn_tiktok_ts('2026/12/09 15:22:21') <> '2026-12-09 18:22:21+00' THEN RAISE EXCEPTION 'financeiro (%)', tz; END IF;
  END LOOP;
END $$;
ROLLBACK;
