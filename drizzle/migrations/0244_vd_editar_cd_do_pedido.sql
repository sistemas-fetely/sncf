SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE d text; a text := '  v_calc := public.fn_vd_calcular(coalesce(v_cli, ''{}''::jsonb), p_itens, p_entrega);
';
BEGIN
  d := pg_get_functiondef('public.vd_editar_pedido'::regproc);
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'Chamada fn_vd_calcular nao encontrada em vd_editar_pedido.'; END IF;
  d := replace(d, a, '  -- 07/12/2026 VD-EDITAR-CD-DO-PEDIDO: o CD gravado no pedido e a verdade na edicao (ignora o que a tela mandar).
  IF (SELECT c.codigo FROM pedidos p JOIN centro_distribuicao c ON c.id = p.origem_centro_id WHERE p.id = v.id) IS NULL THEN
    RAISE EXCEPTION ''Pedido % sem CD de expedicao gravado — corrija o CD antes de editar.'', v.id_externo USING ERRCODE = ''22023''; END IF;
  v_calc := public.fn_vd_calcular(coalesce(v_cli, ''{}''::jsonb), p_itens,
    coalesce(p_entrega, ''{}''::jsonb) || jsonb_build_object(''centro_codigo'',
      (SELECT c.codigo FROM pedidos p JOIN centro_distribuicao c ON c.id = p.origem_centro_id WHERE p.id = v.id)));
');
  EXECUTE d;
END $mig$;