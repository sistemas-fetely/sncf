SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text := pg_get_viewdef('public.vw_venda_direta_gestao'::regclass); a text; b text;
BEGIN
  a := substring(d from 'tp\.id = \(\(g\.endereco_entrega ->> ''transportadora_id''::text\)\)::uuid');
  IF a IS NULL THEN RAISE EXCEPTION 'trecho do join nao encontrado'; END IF;
  b := 'tp.id = CASE WHEN (g.endereco_entrega ->> ''transportadora_id''::text) ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN (g.endereco_entrega ->> ''transportadora_id''::text)::uuid END';
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker = true) AS ' || replace(rtrim(btrim(d), ';'), a, b);
END $do$;