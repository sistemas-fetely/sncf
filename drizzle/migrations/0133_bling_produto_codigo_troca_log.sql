SET LOCAL lock_timeout = '3s';
CREATE TABLE public.bling_produto_codigo_troca_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  executado_em timestamptz NOT NULL DEFAULT now(),
  dry_run boolean NOT NULL,
  resumo jsonb NOT NULL DEFAULT '{}'::jsonb,
  itens jsonb NOT NULL DEFAULT '[]'::jsonb
);
GRANT SELECT ON public.bling_produto_codigo_troca_log TO authenticated;
GRANT ALL ON public.bling_produto_codigo_troca_log TO service_role;
ALTER TABLE public.bling_produto_codigo_troca_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY bling_codigo_troca_log_ler ON public.bling_produto_codigo_troca_log
  FOR SELECT TO authenticated USING (public.usuario_tem_acao('acao.produto_corrigir_externo', auth.uid()));