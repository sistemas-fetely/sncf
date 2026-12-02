CREATE OR REPLACE FUNCTION public.fn_trg_shopify_fulfillment_entrega()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_estado text;
BEGIN
  -- DUPLA-TESTEMUNHA-DE-ENTREGA (30/09/2026): webhook fulfillments/update do Shopify
  -- vira segunda testemunha de entrega. PRIMEIRO-QUE-CONFIRMA-VENCE.
  IF NEW.tracking_number IS NULL OR NEW.shipment_status IS NULL THEN RETURN NEW; END IF;
  SELECT d.estado_canonico INTO v_estado FROM rastreio_status_dim d
   WHERE d.ativo AND d.fonte='shopify' AND d.codigo_evento = NEW.shipment_status;
  IF v_estado IS DISTINCT FROM 'entregue' THEN RETURN NEW; END IF;
  UPDATE pedido_rastreamento r
     SET entregue_fonte='shopify',
         entregue_confirmado_em = COALESCE(NEW.updated_at_shopify, now()),
         atualizado_em = now()
   WHERE r.codigo_rastreio = NEW.tracking_number
     AND r.entregue_fonte IS NULL AND r.entregue IS NOT TRUE;
  RETURN NEW;
END; $function$