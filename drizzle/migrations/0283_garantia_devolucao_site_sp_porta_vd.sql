SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; a text := 'v_r := registrar_devolucao_pedido(o.id, NULL, v_motivo, false, NULL);';
BEGIN
  SELECT pg_get_functiondef('public.fn_garantia_abrir_devolucao'::regproc) INTO d;
  IF position(a IN d)=0 THEN RAISE EXCEPTION 'âncora da porta Site SP sumiu'; END IF;
  d := replace(d, a, $n$-- Site SP: porta da Venda Direta (DEV-SP-), desfecho nenhum = sem reembolso (GAR-REG-SEM-REEMBOLSO)
    v_r := vd_abrir_cancelamento_com_nf(o.id, v_motivo, true, NULL, 'nenhum', NULL);$n$);
  EXECUTE d;
END $do$;