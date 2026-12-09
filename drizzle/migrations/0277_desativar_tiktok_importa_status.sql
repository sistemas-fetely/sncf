SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_derivar_entregue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_estado text; v_correios_entregue boolean; v_shopify_entregue boolean; v_marketplace_entregue boolean;
BEGIN
  v_estado:=public.fn_rastreio_estado_canonico(NEW.eventos,NEW.status_atual);
  v_correios_entregue:=(coalesce(v_estado,'nao_classificado')='entregue');
  v_shopify_entregue:=(NEW.entregue_fonte='shopify' AND NEW.entregue_confirmado_em IS NOT NULL);
  v_marketplace_entregue:=(NEW.entregue_fonte='marketplace' AND NEW.entregue_confirmado_em IS NOT NULL);
  IF v_correios_entregue THEN
    IF NEW.entregue_fonte IS NULL THEN NEW.entregue_fonte:='correios'; NEW.entregue_confirmado_em:=coalesce(NEW.data_ultima_atualizacao,now()); END IF;
    NEW.estado_canonico:='entregue'; NEW.entregue:=true;
  ELSIF v_shopify_entregue OR v_marketplace_entregue THEN
    NEW.estado_canonico:='entregue'; NEW.entregue:=true;
  ELSE
    NEW.estado_canonico:=v_estado; NEW.entregue:=false;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_pedido_entregue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_estagio text; v_fonte text; v_rotulo text; v_quando timestamptz;
BEGIN
  IF NOT public.fn_pedido_rastreio_eh_vigente(NEW.pedido_id,NEW.codigo_rastreio,NEW.criado_em) THEN RETURN NEW; END IF;
  IF NEW.entregue IS NOT TRUE OR NEW.pedido_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.entregue IS TRUE THEN RETURN NEW; END IF;
  v_fonte:=coalesce(NEW.entregue_fonte,'correios');
  v_rotulo:=CASE v_fonte WHEN 'shopify' THEN 'Shopify (fulfillment)' WHEN 'marketplace' THEN 'rastreio do marketplace (Bling)' ELSE 'rastreio dos Correios' END;
  v_quando:=coalesce(NEW.entregue_confirmado_em,NEW.data_ultima_atualizacao,now());
  SELECT estagio INTO v_estagio FROM public.pedidos WHERE id=NEW.pedido_id;
  IF v_estagio IS NULL THEN RETURN NEW; END IF;
  IF v_estagio NOT IN ('faturado','em_transporte') THEN
    INSERT INTO public.pedido_eventos(pedido_id,tipo_evento,descricao,metadata,automatico)
    VALUES(NEW.pedido_id,'alerta_disparado','Entrega confirmada por '||v_rotulo||' mas pedido esta em estagio incompativel - avanco nao aplicado.',
      jsonb_build_object('origem','pedido_rastreamento','tipo','entrega_em_estagio_incompativel','codigo_rastreio',NEW.codigo_rastreio,'entregue_fonte',v_fonte,'estagio_no_momento',v_estagio),true);
    RETURN NEW;
  END IF;
  PERFORM public.fn_transicionar_pedido(NEW.pedido_id,'entregue','confirmacao_rastreio_'||v_fonte,'Entrega confirmada por '||v_rotulo,
    jsonb_build_object('origem','pedido_rastreamento','codigo_rastreio',NEW.codigo_rastreio,'entregue_fonte',v_fonte,'status_atual',NEW.status_atual),NULL);
  UPDATE public.pedidos SET entregue_em=v_quando,entregue_metodo='rastreio_'||v_fonte,area_atual='nenhuma',proxima_acao=NULL WHERE id=NEW.pedido_id;
  INSERT INTO public.pedido_eventos(pedido_id,tipo_evento,descricao,metadata,automatico)
  VALUES(NEW.pedido_id,'entregue','Entrega confirmada por '||v_rotulo,
    jsonb_build_object('fonte','pedido_rastreamento','codigo_rastreio',NEW.codigo_rastreio,'entregue_fonte',v_fonte,'status_atual',NEW.status_atual),true);
  RETURN NEW;
END;
$$;

REVOKE ALL ON public.tiktok_status_importacao_linha, public.tiktok_status_importacao, public.tiktok_status_dim, public.vw_tiktok_status_pedido FROM public, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_tiktok_status_aplicar(text,jsonb,text), public.fn_tiktok_status_preview(text,jsonb,text), public.fn_tiktok_status_alertar(uuid,text,text,text,jsonb), public.fn_tiktok_status_estado(text,text,text,numeric,numeric), public.fn_tiktok_status_normalizar(text) FROM public, anon, authenticated, service_role;
COMMENT ON TABLE public.tiktok_status_importacao_linha IS 'DEPRECATED: importador de status TikTok cancelado em 09/12/2026; remover após permissão para mudanças incompatíveis.';
COMMENT ON TABLE public.tiktok_status_importacao IS 'DEPRECATED: importador de status TikTok cancelado em 09/12/2026; remover após permissão para mudanças incompatíveis.';
COMMENT ON TABLE public.tiktok_status_dim IS 'DEPRECATED: importador de status TikTok cancelado em 09/12/2026; remover após permissão para mudanças incompatíveis.';
COMMENT ON VIEW public.vw_tiktok_status_pedido IS 'DEPRECATED: importador de status TikTok cancelado em 09/12/2026; remover após permissão para mudanças incompatíveis.';
COMMENT ON COLUMN public.devolucao.tiktok_status IS 'DEPRECATED: importador de status TikTok cancelado; remover após permissão.';
COMMENT ON COLUMN public.devolucao.tiktok_substatus IS 'DEPRECATED: importador de status TikTok cancelado; remover após permissão.';
COMMENT ON COLUMN public.devolucao.tiktok_valor_reembolsado IS 'DEPRECATED: importador de status TikTok cancelado; remover após permissão.';
COMMENT ON COLUMN public.devolucao.tiktok_status_atualizado_em IS 'DEPRECATED: importador de status TikTok cancelado; remover após permissão.';

DO $$ BEGIN
  IF pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='fn_trg_rastreio_derivar_entregue')) LIKE '%tiktok_planilha%'
    OR pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='fn_trg_rastreio_pedido_entregue')) LIKE '%tiktok_planilha%' THEN
    RAISE EXCEPTION 'Os gatilhos ainda contêm a fonte cancelada';
  END IF;
END $$;