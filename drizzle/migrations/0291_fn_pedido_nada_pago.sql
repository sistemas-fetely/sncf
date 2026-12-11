-- CANCEL-BONIFICADO: mesma regra de decidir_desfecho_devolucao, para a tela saber se oferece "Sem ressarcimento".
CREATE OR REPLACE FUNCTION public.fn_pedido_nada_pago(p_pedido_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_canal text;
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('postgres','supabase_admin','service_role') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  SELECT canal INTO v_canal FROM pedidos WHERE id = p_pedido_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_canal = 'B2B' THEN
    RETURN coalesce((public.fn_devolucao_haver_disponivel_b2b(p_pedido_id)->>'pago')::numeric, 0) <= 0;
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = p_pedido_id AND pago_em IS NOT NULL);
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_pedido_nada_pago(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_nada_pago(uuid) TO authenticated, service_role;