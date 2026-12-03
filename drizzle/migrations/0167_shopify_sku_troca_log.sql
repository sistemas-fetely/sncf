SET LOCAL lock_timeout = '3s';
CREATE TABLE public.shopify_sku_troca_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dry_run boolean NOT NULL,
  resumo jsonb NOT NULL,
  itens jsonb NOT NULL DEFAULT '[]'::jsonb,
  executado_por uuid NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.shopify_sku_troca_log TO authenticated;
GRANT ALL ON public.shopify_sku_troca_log TO service_role;
ALTER TABLE public.shopify_sku_troca_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.shopify_sku_troca_log FOR SELECT TO authenticated USING (true);