SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE
  v_def text := pg_get_functiondef('public.transicionar_pedido(uuid,text,text,text,boolean)'::regprocedure);
  v_old text := E'         AND status IN (''disponivel'',''parcial'',''aplicado'')\n    ) THEN\n      RAISE EXCEPTION\n        ''Pedido %: sem prova de pagamento';
  v_new text := E'         AND status IN (''disponivel'',''parcial'',''aplicado'')\n    )\n    -- CREDITO-E-PROVA (03/12/2026): credito do cliente aplicado que cobre o pedido inteiro e prova de pagamento.\n    AND coalesce((SELECT sum(ha.valor_aplicado) FROM public.haver_aplicacao ha WHERE ha.pedido_id = p_pedido_id), 0)\n        < (SELECT round(p.valor_liquido, 2) - 0.01 FROM public.pedidos p WHERE p.id = p_pedido_id)\n    THEN\n      RAISE EXCEPTION\n        ''Pedido %: sem prova de pagamento';
  v_n int;
BEGIN
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'CREDITO-E-PROVA: trecho esperado encontrado % vezes', v_n;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$mig$;