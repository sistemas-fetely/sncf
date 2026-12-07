CREATE TABLE IF NOT EXISTS public.escrita_tabela_tela (
  tabela text NOT NULL,
  tela_slug text NOT NULL,
  acao text NOT NULL CHECK (acao IN ('criar','editar','apagar')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tabela, tela_slug, acao)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.escrita_tabela_tela TO authenticated;
GRANT ALL ON public.escrita_tabela_tela TO service_role;
ALTER TABLE public.escrita_tabela_tela ENABLE ROW LEVEL SECURITY;
CREATE POLICY ett_select ON public.escrita_tabela_tela FOR SELECT TO authenticated
  USING ((SELECT public.tem_nivel(3::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')));
CREATE POLICY ett_manage ON public.escrita_tabela_tela FOR ALL TO authenticated
  USING ((SELECT public.tem_nivel(5::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')))
  WITH CHECK ((SELECT public.tem_nivel(5::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')));

CREATE TABLE IF NOT EXISTS public.storage_bucket_tela (
  bucket text NOT NULL,
  tela_slug text NOT NULL,
  acao text NOT NULL CHECK (acao IN ('ler','criar','editar','apagar')),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, tela_slug, acao)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storage_bucket_tela TO authenticated;
GRANT ALL ON public.storage_bucket_tela TO service_role;
ALTER TABLE public.storage_bucket_tela ENABLE ROW LEVEL SECURITY;
CREATE POLICY sbt_select ON public.storage_bucket_tela FOR SELECT TO authenticated
  USING ((SELECT public.tem_nivel(3::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')));
CREATE POLICY sbt_manage ON public.storage_bucket_tela FOR ALL TO authenticated
  USING ((SELECT public.tem_nivel(5::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')))
  WITH CHECK ((SELECT public.tem_nivel(5::smallint)) OR (SELECT public.has_role(auth.uid(),'super_admin')));

CREATE OR REPLACE FUNCTION public.pode_escrever_tabela(p_tabela text, p_acao text, p_user uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    has_role(p_user, 'super_admin'::app_role)
    OR NOT EXISTS (SELECT 1 FROM escrita_tabela_tela e WHERE e.tabela = p_tabela AND e.acao = p_acao)
    OR EXISTS (
      SELECT 1 FROM escrita_tabela_tela e
      JOIN vw_concessao_viva v ON v.slug = e.tela_slug AND v.user_id = p_user
      WHERE e.tabela = p_tabela AND e.acao = p_acao
        AND CASE p_acao WHEN 'criar' THEN v.pode_criar WHEN 'editar' THEN v.pode_editar WHEN 'apagar' THEN v.pode_apagar ELSE false END);
$$;

CREATE OR REPLACE FUNCTION public.pode_usar_bucket(p_bucket text, p_acao text, p_user uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    has_role(p_user, 'super_admin'::app_role)
    OR NOT EXISTS (SELECT 1 FROM storage_bucket_tela b WHERE b.bucket = p_bucket AND b.acao = p_acao)
    OR EXISTS (
      SELECT 1 FROM storage_bucket_tela b
      JOIN vw_concessao_viva v ON v.slug = b.tela_slug AND v.user_id = p_user
      WHERE b.bucket = p_bucket AND b.acao = p_acao
        AND CASE p_acao WHEN 'ler' THEN v.pode_ver WHEN 'criar' THEN v.pode_criar WHEN 'editar' THEN v.pode_editar WHEN 'apagar' THEN v.pode_apagar ELSE false END);
$$;
REVOKE EXECUTE ON FUNCTION public.pode_escrever_tabela(text,text,uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.pode_usar_bucket(text,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_escrever_tabela(text,text,uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pode_usar_bucket(text,text,uuid) TO authenticated, service_role;