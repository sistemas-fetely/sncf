SET LOCAL lock_timeout = '3s';
ALTER TABLE public.backup_concessao_vd0254_20261210 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_fn_cancel_bonificado_20261210 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.backup_concessao_vd0254_20261210, public.backup_fn_cancel_bonificado_20261210 FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.backup_concessao_vd0254_20261210, public.backup_fn_cancel_bonificado_20261210 TO service_role;