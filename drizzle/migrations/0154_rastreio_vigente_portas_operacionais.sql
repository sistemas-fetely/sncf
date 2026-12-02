SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE definicao text;
BEGIN
  -- A ponte deve ler o código atual do SNCF, não esperar o webhook Shopify.
  definicao := pg_get_functiondef('public.fn_b2c_abrir_devolucao_por_rastreio(boolean)'::regprocedure);
  definicao := replace(definicao, 'FROM shopify_pedidos sp', 'FROM public.vw_shopify_pedidos_rastreio sp');
  EXECUTE definicao;

  -- A leitura histórica de dono continua necessária para impedir reuso entre pedidos.
  -- Só o uso operacional do código, no mesmo pedido, passa pela fonte vigente.
  definicao := pg_get_functiondef('public.fn_mesa_sp_despachar(uuid,text,text,text)'::regprocedure);
  definicao := replace(definicao, 'IF coalesce(v_dono_achou, false) AND v_dono_pedido IS DISTINCT FROM p_pedido_id THEN', $guard$
    IF coalesce(v_dono_achou, false) AND v_dono_pedido = p_pedido_id
       AND NOT EXISTS (SELECT 1 FROM public.vw_pedido_rastreio_vigente r WHERE r.pedido_id = p_pedido_id AND r.codigo_rastreio = v_cod) THEN
      RAISE EXCEPTION 'Código % pertence ao envio anterior e não é o rastreio vigente deste pedido.', v_cod;
    END IF;
    IF coalesce(v_dono_achou, false) AND v_dono_pedido IS DISTINCT FROM p_pedido_id THEN$guard$);
  IF definicao NOT LIKE '%Código % pertence ao envio anterior%' THEN RAISE EXCEPTION 'Formato inesperado do despacho Mesa SP'; END IF;
  EXECUTE definicao;
END $migration$;