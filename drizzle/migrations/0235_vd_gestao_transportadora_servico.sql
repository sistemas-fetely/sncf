SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text := pg_get_viewdef('public.vw_venda_direta_gestao'::regclass);
BEGIN
  d := rtrim(btrim(d), ';');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker = true) AS SELECT g.*, '
    || 'coalesce(nullif(btrim(tp.nome_fantasia),''''), tp.razao_social) AS transportadora_nome, '
    || 'nullif(btrim(g.endereco_entrega->>''servico''),'''') AS entrega_servico '
    || 'FROM (' || d || ') g LEFT JOIN public.parceiros_comerciais tp ON '
    || '(g.endereco_entrega->>''transportadora_id'') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' '
    || 'AND tp.id = (g.endereco_entrega->>''transportadora_id'')::uuid';
END $do$;