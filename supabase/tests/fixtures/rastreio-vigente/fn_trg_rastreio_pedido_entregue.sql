CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_pedido_entregue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_estagio text;
  v_fonte   text;
  v_rotulo  text;
  v_quando  timestamptz;
BEGIN
  IF NEW.entregue IS NOT TRUE OR NEW.pedido_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.entregue IS TRUE THEN
    RETURN NEW;
  END IF;

  -- DUPLA-TESTEMUNHA-DE-ENTREGA (30/09/2026): a propagacao registra QUAL fonte confirmou.
  -- RASTREIO-MARKETPLACE-TERCEIRA-TESTEMUNHA (13/11/2026): fonte 'marketplace' (Bling, ML/TIK/SPE).
  v_fonte  := COALESCE(NEW.entregue_fonte, 'correios');
  v_rotulo := CASE v_fonte WHEN 'shopify' THEN 'Shopify (fulfillment)' WHEN 'marketplace' THEN 'rastreio do marketplace (Bling)' ELSE 'rastreio dos Correios' END;
  v_quando := COALESCE(NEW.entregue_confirmado_em, NEW.data_ultima_atualizacao, now());

  SELECT estagio INTO v_estagio FROM pedidos WHERE id = NEW.pedido_id;
  IF v_estagio IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_estagio NOT IN ('faturado','em_transporte') THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
    VALUES (NEW.pedido_id, 'alerta_disparado',
      'Entrega confirmada por ' || v_rotulo || ' mas pedido esta em estagio incompativel - avanco nao aplicado.',
      jsonb_build_object('origem','pedido_rastreamento','tipo','entrega_em_estagio_incompativel',
        'codigo_rastreio', NEW.codigo_rastreio, 'entregue_fonte', v_fonte,
        'estagio_no_momento', v_estagio), true);
    RETURN NEW;
  END IF;

  PERFORM fn_transicionar_pedido(NEW.pedido_id, 'entregue'::text,
    ('confirmacao_rastreio_' || v_fonte)::text,
    'Entrega confirmada por ' || v_rotulo,
    jsonb_build_object('origem','pedido_rastreamento','codigo_rastreio', NEW.codigo_rastreio,
      'entregue_fonte', v_fonte, 'status_atual', NEW.status_atual), NULL::text);

  UPDATE pedidos
     SET entregue_em = v_quando,
         entregue_metodo = 'rastreio_' || v_fonte,
         area_atual = 'nenhuma',
         proxima_acao = NULL
   WHERE id = NEW.pedido_id;

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (NEW.pedido_id, 'entregue',
    'Entrega confirmada por ' || v_rotulo,
    jsonb_build_object('fonte','pedido_rastreamento','codigo_rastreio', NEW.codigo_rastreio,
      'entregue_fonte', v_fonte, 'status_atual', NEW.status_atual), true);

  RETURN NEW;
END;
$function$