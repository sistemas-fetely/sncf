SET LOCAL lock_timeout = '3s';
ALTER TABLE public._snap_reserva_20261206 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public._snap_reserva_20261206 FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_catalogo_aplicar_locais(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_catalogo_aplicar_locais(uuid[], uuid) TO service_role;