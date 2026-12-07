CREATE TABLE public.backup_bling_cards_dev_compra_d008_20261207 (
  bling_id bigint PRIMARY KEY,
  sku text NOT NULL,
  situacao text NOT NULL,
  gravado_em timestamptz NOT NULL DEFAULT now(),
  reativado_em timestamptz,
  restaurado_em timestamptz
);
GRANT ALL ON public.backup_bling_cards_dev_compra_d008_20261207 TO service_role;
ALTER TABLE public.backup_bling_cards_dev_compra_d008_20261207 ENABLE ROW LEVEL SECURITY;