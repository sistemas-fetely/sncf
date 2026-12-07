SET LOCAL lock_timeout = '3s';
CREATE TABLE public.seguranca_mapa_proposta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area text NOT NULL DEFAULT 'pagamentos_financeiro',
  tipo text NOT NULL CHECK (tipo IN ('tabela','bucket','edge','funcao')),
  objeto text NOT NULL,
  acao text CHECK (acao IN ('ler','criar','editar','apagar')),
  tela_slug text,
  confianca text NOT NULL CHECK (confianca IN ('alta','baixa','sem_tela')),
  recomendacao text NOT NULL DEFAULT 'mapear' CHECK (recomendacao IN ('mapear','manter_aberta','so_servico','ja_travado','saida_a','saida_b','fora_rls')),
  evidencia text NOT NULL,
  observacao text,
  decisao_flavio text,
  revisado_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.seguranca_mapa_proposta IS 'Proposta deduzida do código para os mapas escrita_tabela_tela/leitura_tabela_tela/storage_bucket_tela. NÃO é mapa vivo: linhas aqui não ligam trava nenhuma.';
GRANT SELECT, INSERT, UPDATE, DELETE ON public.seguranca_mapa_proposta TO authenticated;
GRANT ALL ON public.seguranca_mapa_proposta TO service_role;
ALTER TABLE public.seguranca_mapa_proposta ENABLE ROW LEVEL SECURITY;
CREATE POLICY smp_super_admin ON public.seguranca_mapa_proposta FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'super_admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'super_admin'::public.app_role));