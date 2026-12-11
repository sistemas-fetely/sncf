-- PERF-VARREDURA-3 (11/12/2026): indices para fn_produto_sku_por_codigo (sync de estoque Bling e importacoes).
-- O indice existente (sistema, upper(btrim(codigo))) nao serve para busca so pelo codigo. Nenhum dado muda.
CREATE INDEX IF NOT EXISTS ix_produto_codigo_sistema_codigo ON public.produto_codigo_sistema (upper(btrim(codigo)));
CREATE INDEX IF NOT EXISTS ix_sncf_produtos_upper_sku ON public.sncf_produtos (upper(sku));