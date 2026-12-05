SET LOCAL lock_timeout = '3s';
REVOKE ALL ON TABLE public.ncm_nf_confirmacao FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ncm_nf_confirmacao TO authenticated;
GRANT ALL ON TABLE public.ncm_nf_confirmacao TO service_role;