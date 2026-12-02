SET LOCAL lock_timeout = '3s';

CREATE TABLE public.produto_codigo_sistema (
  sku text NOT NULL REFERENCES public.sncf_produtos(sku) ON UPDATE CASCADE,
  sistema text NOT NULL REFERENCES public.divergencia_sistema_dim(slug),
  codigo text NOT NULL,
  origem text NOT NULL DEFAULT 'carga_inicial',
  criado_em timestamptz NOT NULL DEFAULT now(),
  criado_por uuid NULL,
  PRIMARY KEY (sku, sistema)
);
CREATE UNIQUE INDEX produto_codigo_sistema_codigo_uq ON public.produto_codigo_sistema (sistema, upper(btrim(codigo)));

GRANT SELECT ON public.produto_codigo_sistema TO authenticated;
GRANT ALL ON public.produto_codigo_sistema TO service_role;
ALTER TABLE public.produto_codigo_sistema ENABLE ROW LEVEL SECURITY;
CREATE POLICY produto_codigo_sistema_select ON public.produto_codigo_sistema FOR SELECT TO authenticated USING (true);

INSERT INTO public.produto_codigo_sistema (sku, sistema, codigo, origem)
SELECT p.sku, 'XPM', btrim(x.codigo), 'carga_inicial'
FROM public.sncf_produtos p JOIN public.xpm_produtos_cache x ON btrim(x.codigo) = btrim(p.codigo_externo)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.fn_produto_codigo_sistema(p_sku text, p_sistema text)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(
    (SELECT codigo FROM public.produto_codigo_sistema WHERE sku = btrim(p_sku) AND sistema = p_sistema),
    (SELECT codigo_externo FROM public.sncf_produtos WHERE sku = btrim(p_sku)),
    btrim(p_sku));
$$;