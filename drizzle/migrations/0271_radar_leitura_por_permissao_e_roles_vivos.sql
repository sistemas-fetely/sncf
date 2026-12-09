SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_bi_pode_ler()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ SELECT auth.uid() IS NOT NULL AND (
  public.is_controladoria(auth.uid())
  OR public.has_role(auth.uid(),'super_admin'::public.app_role)
  OR public.pode_ver_tela('tela.bi_radar_b2c', auth.uid())
  OR public.pode_ver_tela('tela.bi_radar_casa', auth.uid())
); $function$;

CREATE OR REPLACE FUNCTION public.get_user_roles(_user_id uuid)
 RETURNS SETOF app_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT role FROM public.user_roles
  WHERE user_id = _user_id
    AND revogado_em IS NULL
    AND (valido_ate IS NULL OR valido_ate > now())
$function$;