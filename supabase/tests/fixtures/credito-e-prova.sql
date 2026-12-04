-- Guarda copiada da definição viva de transicionar_pedido após a migration 0182 (CREDITO-E-PROVA).
CREATE TABLE public.titulo_a_receber(pedido_id uuid,eh_entrada boolean,status text);
CREATE FUNCTION public.transicionar_pedido(p_pedido_id uuid,p_para_estagio text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_pedido record; v_destino text := p_para_estagio;
BEGIN
  SELECT * INTO v_pedido FROM public.pedidos WHERE id=p_pedido_id;
  IF v_pedido.estagio = 'aguardando_pagamento'
     AND v_destino NOT IN ('aguardando_pagamento','cobranca','cancelado','recuperacao_venda','em_analise_credito')
  THEN
    IF EXISTS (SELECT 1 FROM public.pedido_portao WHERE pedido_id = p_pedido_id AND status = 'provisorio') THEN
      RAISE EXCEPTION 'Pedido %: portão ainda provisório (pagamento não confirmado).', p_pedido_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.titulo_a_receber WHERE pedido_id = p_pedido_id AND eh_entrada = true AND status <> 'cancelado')
    AND NOT EXISTS (SELECT 1 FROM public.pedido_portao WHERE pedido_id = p_pedido_id AND status = 'pago')
    AND NOT EXISTS (SELECT 1 FROM public.haver_cliente WHERE origem_pedido_id = p_pedido_id AND origem = 'adiantamento' AND status IN ('disponivel','parcial','aplicado'))
    AND coalesce((SELECT sum(ha.valor_aplicado) FROM public.haver_aplicacao ha WHERE ha.pedido_id = p_pedido_id), 0)
        < (SELECT round(p.valor_liquido, 2) - 0.01 FROM public.pedidos p WHERE p.id = p_pedido_id)
    THEN
      RAISE EXCEPTION 'Pedido %: sem prova de pagamento (título de entrada, portão pago ou adiantamento).', p_pedido_id;
    END IF;
  END IF;
  UPDATE public.pedidos SET estagio=p_para_estagio WHERE id=p_pedido_id;
END; $$;
-- A descida passa pela guarda real (substitui o double do fixture base).
CREATE OR REPLACE FUNCTION public.fn_pedido_descer_apos_pagamento(p_id uuid,p_destino text,p_motivo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM public.transicionar_pedido(p_id,'descendo_bling'); END; $$;
