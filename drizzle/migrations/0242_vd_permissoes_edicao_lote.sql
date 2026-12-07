CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao_lote(p_ids uuid[])
 RETURNS TABLE(pedido_id uuid, permissoes jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: mesma fonte (fn_vd_permissoes_edicao) para a lista; ignora o que nao e Venda Direta.
  SELECT p.id, public.fn_vd_permissoes_edicao(p.id)
    FROM pedidos p
   WHERE p.id = ANY(p_ids) AND p.origem = 'venda_direta';
$function$;
REVOKE ALL ON FUNCTION public.fn_vd_permissoes_edicao_lote(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_permissoes_edicao_lote(uuid[]) TO authenticated, service_role;