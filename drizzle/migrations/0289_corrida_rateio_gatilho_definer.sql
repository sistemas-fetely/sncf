-- O gatilho adiado roda no commit como o usuário logado; a checagem do rateio é interna (sem EXECUTE para authenticated).
ALTER FUNCTION public.fn_trg_corrida_rateio() SECURITY DEFINER;
ALTER FUNCTION public.fn_trg_corrida_rateio() SET search_path TO 'public';
REVOKE ALL ON FUNCTION public.fn_trg_corrida_rateio() FROM public, anon, authenticated;