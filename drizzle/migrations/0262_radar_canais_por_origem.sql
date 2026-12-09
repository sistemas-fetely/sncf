SET LOCAL lock_timeout = '3s';

ALTER TABLE public.bi_canal_dim ADD COLUMN consolida_em text;
ALTER TABLE public.bi_canal_dim ADD COLUMN fonte text;
ALTER TABLE public.bi_canal_dim ADD COLUMN marketplace_codigo text;

UPDATE public.bi_canal_dim SET fonte = CASE codigo
  WHEN 'b2c' THEN 'consolidado'
  WHEN 'site_sp' THEN 'pedidos_vd'
  WHEN 'meli' THEN 'pedidos_marketplace'
  ELSE 'nao_implementado'
END WHERE fonte IS NULL;
UPDATE public.bi_canal_dim SET marketplace_codigo = 'ML' WHERE codigo = 'meli' AND marketplace_codigo IS NULL;

ALTER TABLE public.bi_canal_dim ALTER COLUMN fonte SET NOT NULL;
ALTER TABLE public.bi_canal_dim ADD CONSTRAINT bi_canal_dim_consolida_em_fkey FOREIGN KEY (consolida_em) REFERENCES public.bi_canal_dim(codigo);
ALTER TABLE public.bi_canal_dim ADD CONSTRAINT bi_canal_dim_fonte_check CHECK (fonte IN ('shopify_loja','shopify_tiktok','pedidos_vd','pedidos_marketplace','consolidado','nao_implementado'));

INSERT INTO public.bi_canal_dim(codigo,nome,ordem,ativo,consolida_em,fonte,marketplace_codigo) VALUES
  ('b2c','B2C Total',1,true,NULL,'consolidado',NULL),
  ('loja','Loja Shopify',2,true,'b2c','shopify_loja',NULL),
  ('tiktok','TikTok Shop',3,true,'b2c','shopify_tiktok',NULL),
  ('site_sp','Site SP / Venda Direta',4,true,'b2c','pedidos_vd',NULL),
  ('meli','Mercado Livre',5,true,'b2c','pedidos_marketplace','ML'),
  ('shopee','Shopee',6,true,'b2c','pedidos_marketplace','SPE'),
  ('b2b','B2B',7,false,NULL,'nao_implementado',NULL)
ON CONFLICT (codigo) DO UPDATE SET
  nome=excluded.nome,ordem=excluded.ordem,ativo=excluded.ativo,
  consolida_em=excluded.consolida_em,fonte=excluded.fonte,
  marketplace_codigo=excluded.marketplace_codigo;

CREATE OR REPLACE FUNCTION public.fn_bi_venda_dia_calcular(p_canal text,p_dia date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  c public.bi_canal_dim;
  v_inicio timestamptz;
  v_fim timestamptz;
BEGIN
  IF p_dia IS NULL THEN RAISE EXCEPTION 'Dia inválido para o cálculo do Radar.'; END IF;
  SELECT * INTO c FROM public.bi_canal_dim WHERE codigo=p_canal;
  IF NOT FOUND THEN RAISE EXCEPTION 'Canal não cadastrado: %',coalesce(p_canal,'(vazio)'); END IF;
  IF c.fonte='nao_implementado' THEN RAISE EXCEPTION 'Canal ainda não implementado: %',p_canal; END IF;
  IF c.fonte NOT IN ('shopify_loja','shopify_tiktok','pedidos_vd','pedidos_marketplace','consolidado') THEN
    RAISE EXCEPTION 'Fonte de canal desconhecida para %: %',p_canal,c.fonte;
  END IF;
  IF c.fonte='pedidos_marketplace' AND c.marketplace_codigo IS NULL THEN
    RAISE EXCEPTION 'Canal % sem marketplace_codigo configurado.',p_canal;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('bi:'||p_canal||':'||p_dia));
  v_inicio:=p_dia::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_fim:=(p_dia+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';

  IF c.fonte='consolidado' THEN
    WITH filhos AS (
      SELECT d.* FROM public.bi_venda_dia d
      JOIN public.bi_canal_dim fc ON fc.codigo=d.canal
      WHERE d.dia=p_dia AND fc.consolida_em=p_canal AND fc.ativo AND fc.fonte<>'nao_implementado'
    ), agg AS (
      SELECT
        count(*) FILTER (WHERE pedidos>0)::integer AS com_venda,
        count(*) FILTER (WHERE pedidos>0 AND cmv IS NOT NULL)::integer AS com_cmv,
        count(*) FILTER (WHERE pedidos>0 AND margem_contribuicao IS NOT NULL)::integer AS com_margem,
        coalesce(sum(pedidos),0)::integer pedidos,
        coalesce(sum(pedidos_cancelados),0)::integer cancelados,
        coalesce(sum(receita_bruta),0) bruta,
        coalesce(sum(descontos),0) descontos,
        coalesce(sum(frete_cobrado),0) frete,
        coalesce(sum(reembolsos),0) reembolsos,
        coalesce(sum(receita_liquida),0) liquida,
        coalesce(sum(itens),0)::integer itens,
        coalesce(sum(clientes_novos),0)::integer novos,
        coalesce(sum(clientes_recorrentes),0)::integer recorrentes,
        coalesce(sum(checkouts),0)::integer checkouts,
        coalesce(sum(checkouts_abandonados),0)::integer abandonados,
        coalesce(sum(valor_abandonado),0) abandonado,
        sum(cmv) cmv,sum(margem_contribuicao) margem
      FROM filhos
    )
    INSERT INTO public.bi_venda_dia(canal,dia,pedidos,pedidos_cancelados,receita_bruta,descontos,frete_cobrado,reembolsos,receita_liquida,itens,ticket_medio,itens_por_pedido,clientes_novos,clientes_recorrentes,checkouts,checkouts_abandonados,valor_abandonado,cmv,margem_contribuicao,margem_pct,calculado_em)
    SELECT p_canal,p_dia,a.pedidos,a.cancelados,a.bruta,a.descontos,a.frete,a.reembolsos,a.liquida,a.itens,
      a.liquida/nullif(a.pedidos,0),a.itens::numeric/nullif(a.pedidos,0),a.novos,a.recorrentes,
      a.checkouts,a.abandonados,a.abandonado,
      CASE WHEN a.com_venda=a.com_cmv THEN a.cmv END,
      CASE WHEN a.com_venda=a.com_margem THEN a.margem END,
      CASE WHEN a.com_venda=a.com_margem THEN a.margem/nullif(a.liquida,0) END,now()
    FROM agg a
    ON CONFLICT(canal,dia) DO UPDATE SET pedidos=excluded.pedidos,pedidos_cancelados=excluded.pedidos_cancelados,
      receita_bruta=excluded.receita_bruta,descontos=excluded.descontos,frete_cobrado=excluded.frete_cobrado,
      reembolsos=excluded.reembolsos,receita_liquida=excluded.receita_liquida,itens=excluded.itens,
      ticket_medio=excluded.ticket_medio,itens_por_pedido=excluded.itens_por_pedido,
      clientes_novos=excluded.clientes_novos,clientes_recorrentes=excluded.clientes_recorrentes,
      checkouts=excluded.checkouts,checkouts_abandonados=excluded.checkouts_abandonados,
      valor_abandonado=excluded.valor_abandonado,cmv=excluded.cmv,
      margem_contribuicao=excluded.margem_contribuicao,margem_pct=excluded.margem_pct,calculado_em=now();

    DELETE FROM public.bi_venda_segmento_dia WHERE canal=p_canal AND dia=p_dia;
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,itens,receita)
    SELECT p_canal,p_dia,s.tipo,s.chave,max(s.nome),sum(s.pedidos)::integer,sum(s.itens)::integer,sum(s.receita)
    FROM public.bi_venda_segmento_dia s
    JOIN public.bi_canal_dim fc ON fc.codigo=s.canal
    WHERE s.dia=p_dia AND fc.consolida_em=p_canal AND fc.ativo AND fc.fonte<>'nao_implementado'
    GROUP BY s.tipo,s.chave;

  ELSIF c.fonte IN ('shopify_loja','shopify_tiktok') THEN
    WITH pagos AS (
      SELECT * FROM public.shopify_pedidos
      WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL
        AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(tags,'') ILIKE '%TikTokOrderID:%'
                 ELSE coalesce(tags,'') NOT ILIKE '%TikTokOrderID:%' END
    ), vendas AS (
      SELECT count(*)::integer pedidos,coalesce(sum(subtotal),0) bruta,
        coalesce(sum(discount_amount),0) descontos,coalesce(sum(shipping_cost),0) frete,
        coalesce(sum(refunded_amount),0) reembolsos,
        coalesce(sum(coalesce(total,0)-coalesce(refunded_amount,0)),0) liquida FROM pagos
    ), quantidades AS (
      SELECT coalesce(sum(coalesce(i.current_quantity,i.quantity,0)),0)::integer itens
      FROM public.shopify_itens i JOIN pagos p ON p.shopify_id=i.pedido_id
    ), clientes_dia AS (
      SELECT DISTINCT cl.customer_id FROM public.shopify_pedido_cliente cl JOIN pagos p ON p.shopify_id=cl.shopify_id
      WHERE c.fonte='shopify_loja' AND cl.customer_id IS NOT NULL
    ), primeiros AS (
      SELECT cl.customer_id,min((p.paid_at AT TIME ZONE 'America/Sao_Paulo')::date) dia
      FROM public.shopify_pedido_cliente cl JOIN public.shopify_pedidos p ON p.shopify_id=cl.shopify_id
      WHERE p.paid_at IS NOT NULL AND p.cancelled_at IS NULL
        AND coalesce(p.tags,'') NOT ILIKE '%TikTokOrderID:%'
        AND cl.customer_id IN(SELECT customer_id FROM clientes_dia)
      GROUP BY cl.customer_id
    ), clientes AS (
      SELECT count(*) FILTER(WHERE dia=p_dia)::integer novos,
        count(*) FILTER(WHERE dia<p_dia)::integer recorrentes FROM primeiros
    ), checks AS (
      SELECT CASE WHEN c.fonte='shopify_loja' THEN count(*) ELSE 0 END::integer total,
        CASE WHEN c.fonte='shopify_loja' THEN count(*) FILTER(WHERE completed_at IS NULL) ELSE 0 END::integer abandonados,
        CASE WHEN c.fonte='shopify_loja' THEN coalesce(sum(total_price) FILTER(WHERE completed_at IS NULL),0) ELSE 0 END valor
      FROM public.shopify_checkouts
      WHERE created_at_shopify>=v_inicio AND created_at_shopify<v_fim AND c.fonte='shopify_loja'
    ), custos AS (
      SELECT CASE WHEN count(*)=count(r.cmv) THEN sum(r.cmv) END cmv,
        CASE WHEN count(*)=count(r.margem_contribuicao) THEN sum(r.margem_contribuicao) END margem
      FROM pagos p LEFT JOIN public.vw_pedido_rentabilidade r
        ON upper(r.canal)='B2C' AND r.id_externo='SHP-'||replace(p.order_name,'#','')
    ), cancelados AS (
      SELECT count(*)::integer qtd FROM public.shopify_pedidos
      WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NOT NULL
        AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(tags,'') ILIKE '%TikTokOrderID:%'
                 ELSE coalesce(tags,'') NOT ILIKE '%TikTokOrderID:%' END
    )
    INSERT INTO public.bi_venda_dia(canal,dia,pedidos,pedidos_cancelados,receita_bruta,descontos,frete_cobrado,reembolsos,receita_liquida,itens,ticket_medio,itens_por_pedido,clientes_novos,clientes_recorrentes,checkouts,checkouts_abandonados,valor_abandonado,cmv,margem_contribuicao,margem_pct,calculado_em)
    SELECT p_canal,p_dia,v.pedidos,z.qtd,v.bruta,v.descontos,v.frete,v.reembolsos,v.liquida,q.itens,
      v.liquida/nullif(v.pedidos,0),q.itens::numeric/nullif(v.pedidos,0),cl.novos,cl.recorrentes,
      k.total,k.abandonados,k.valor,u.cmv,u.margem,u.margem/nullif(v.liquida,0),now()
    FROM vendas v CROSS JOIN quantidades q CROSS JOIN clientes cl CROSS JOIN checks k CROSS JOIN custos u CROSS JOIN cancelados z
    ON CONFLICT(canal,dia) DO UPDATE SET pedidos=excluded.pedidos,pedidos_cancelados=excluded.pedidos_cancelados,
      receita_bruta=excluded.receita_bruta,descontos=excluded.descontos,frete_cobrado=excluded.frete_cobrado,
      reembolsos=excluded.reembolsos,receita_liquida=excluded.receita_liquida,itens=excluded.itens,
      ticket_medio=excluded.ticket_medio,itens_por_pedido=excluded.itens_por_pedido,
      clientes_novos=excluded.clientes_novos,clientes_recorrentes=excluded.clientes_recorrentes,
      checkouts=excluded.checkouts,checkouts_abandonados=excluded.checkouts_abandonados,
      valor_abandonado=excluded.valor_abandonado,cmv=excluded.cmv,
      margem_contribuicao=excluded.margem_contribuicao,margem_pct=excluded.margem_pct,calculado_em=now();

    DELETE FROM public.bi_venda_segmento_dia WHERE canal=p_canal AND dia=p_dia;
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,itens,receita)
    SELECT p_canal,p_dia,'produto',coalesce(nullif(i.sku,''),i.product_name,'sem_codigo'),
      coalesce(max(i.product_name),max(i.sku),'Sem identificação'),count(DISTINCT p.shopify_id)::integer,
      sum(coalesce(i.current_quantity,i.quantity,0))::integer,
      sum(coalesce(i.current_quantity,i.quantity,0)*coalesce(i.unit_price,0))
    FROM public.shopify_itens i JOIN public.shopify_pedidos p ON p.shopify_id=i.pedido_id
    WHERE p.paid_at>=v_inicio AND p.paid_at<v_fim AND p.cancelled_at IS NULL
      AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(p.tags,'') ILIKE '%TikTokOrderID:%'
               ELSE coalesce(p.tags,'') NOT ILIKE '%TikTokOrderID:%' END
    GROUP BY coalesce(nullif(i.sku,''),i.product_name,'sem_codigo');
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
    SELECT p_canal,p_dia,'pagamento',coalesce(nullif(payment_method,''),'nao_informado'),
      coalesce(max(nullif(payment_method,'')),'Não informado'),count(*)::integer,
      sum(coalesce(total,0)-coalesce(refunded_amount,0))
    FROM public.shopify_pedidos
    WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL
      AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(tags,'') ILIKE '%TikTokOrderID:%'
               ELSE coalesce(tags,'') NOT ILIKE '%TikTokOrderID:%' END
    GROUP BY coalesce(nullif(payment_method,''),'nao_informado');
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
    SELECT p_canal,p_dia,'uf',coalesce(nullif(shipping_province,''),'nao_informada'),
      coalesce(max(nullif(shipping_province,'')),'Não informada'),count(*)::integer,
      sum(coalesce(total,0)-coalesce(refunded_amount,0))
    FROM public.shopify_pedidos
    WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL
      AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(tags,'') ILIKE '%TikTokOrderID:%'
               ELSE coalesce(tags,'') NOT ILIKE '%TikTokOrderID:%' END
    GROUP BY coalesce(nullif(shipping_province,''),'nao_informada');

  ELSE
    WITH base AS (
      SELECT p.*,coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
        WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em) AS momento
      FROM public.pedidos p
      WHERE p.canal='B2C' AND (
        (c.fonte='pedidos_vd' AND p.origem='venda_direta') OR
        (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo)
      )
    ), vendas_dia AS (
      SELECT * FROM base WHERE momento>=v_inicio AND momento<v_fim
        AND estagio NOT IN ('cancelado','aguardando_pagamento')
        AND (c.fonte<>'pedidos_vd' OR coalesce(forma_solicitada,'')<>'sem_pagamento')
    ), vendas AS (
      SELECT count(*)::integer pedidos,coalesce(sum(valor_bruto),0) bruta,
        coalesce(sum(greatest(coalesce(valor_bruto,0)+coalesce(valor_frete,0)-coalesce(valor_liquido,0),0)),0) descontos,
        coalesce(sum(valor_frete),0) frete,0::numeric reembolsos,coalesce(sum(valor_liquido),0) liquida
      FROM vendas_dia
    ), quantidades AS (
      SELECT coalesce(sum(coalesce(i.quantidade,0)),0)::integer itens
      FROM public.pedido_itens i JOIN vendas_dia p ON p.id=i.pedido_id
    ), custos AS (
      SELECT CASE WHEN count(*)=count(r.cmv) THEN sum(r.cmv) END cmv,
        CASE WHEN count(*)=count(r.margem_contribuicao) THEN sum(r.margem_contribuicao) END margem
      FROM vendas_dia p LEFT JOIN public.vw_pedido_rentabilidade r ON r.pedido_id=p.id
    ), cancelados AS (
      SELECT count(*)::integer qtd FROM public.pedidos p
      WHERE p.canal='B2C' AND p.estagio='cancelado' AND p.recebido_em>=v_inicio AND p.recebido_em<v_fim
        AND ((c.fonte='pedidos_vd' AND p.origem='venda_direta' AND coalesce(p.forma_solicitada,'')<>'sem_pagamento') OR
             (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo))
    )
    INSERT INTO public.bi_venda_dia(canal,dia,pedidos,pedidos_cancelados,receita_bruta,descontos,frete_cobrado,reembolsos,receita_liquida,itens,ticket_medio,itens_por_pedido,clientes_novos,clientes_recorrentes,checkouts,checkouts_abandonados,valor_abandonado,cmv,margem_contribuicao,margem_pct,calculado_em)
    SELECT p_canal,p_dia,v.pedidos,z.qtd,v.bruta,v.descontos,v.frete,v.reembolsos,v.liquida,q.itens,
      v.liquida/nullif(v.pedidos,0),q.itens::numeric/nullif(v.pedidos,0),0,0,0,0,0,
      u.cmv,u.margem,u.margem/nullif(v.liquida,0),now()
    FROM vendas v CROSS JOIN quantidades q CROSS JOIN custos u CROSS JOIN cancelados z
    ON CONFLICT(canal,dia) DO UPDATE SET pedidos=excluded.pedidos,pedidos_cancelados=excluded.pedidos_cancelados,
      receita_bruta=excluded.receita_bruta,descontos=excluded.descontos,frete_cobrado=excluded.frete_cobrado,
      reembolsos=excluded.reembolsos,receita_liquida=excluded.receita_liquida,itens=excluded.itens,
      ticket_medio=excluded.ticket_medio,itens_por_pedido=excluded.itens_por_pedido,
      clientes_novos=0,clientes_recorrentes=0,checkouts=0,checkouts_abandonados=0,valor_abandonado=0,
      cmv=excluded.cmv,margem_contribuicao=excluded.margem_contribuicao,margem_pct=excluded.margem_pct,calculado_em=now();

    DELETE FROM public.bi_venda_segmento_dia WHERE canal=p_canal AND dia=p_dia;
    WITH vendas_dia AS (
      SELECT p.* FROM public.pedidos p
      WHERE p.canal='B2C' AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)>=v_inicio
        AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)<v_fim
        AND p.estagio NOT IN ('cancelado','aguardando_pagamento')
        AND ((c.fonte='pedidos_vd' AND p.origem='venda_direta' AND coalesce(p.forma_solicitada,'')<>'sem_pagamento') OR
             (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo))
    )
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,itens,receita)
    SELECT p_canal,p_dia,'produto',coalesce(nullif(i.sku,''),'sem_codigo'),
      coalesce(max(i.descricao),max(i.sku),'Sem identificação'),count(DISTINCT p.id)::integer,
      sum(coalesce(i.quantidade,0))::integer,
      sum(coalesce(i.subtotal,coalesce(i.quantidade,0)*coalesce(i.valor_unitario,0)))
    FROM public.pedido_itens i JOIN vendas_dia p ON p.id=i.pedido_id
    GROUP BY coalesce(nullif(i.sku,''),'sem_codigo');
    WITH vendas_dia AS (
      SELECT p.* FROM public.pedidos p
      WHERE p.canal='B2C' AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)>=v_inicio
        AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)<v_fim
        AND p.estagio NOT IN ('cancelado','aguardando_pagamento')
        AND ((c.fonte='pedidos_vd' AND p.origem='venda_direta' AND coalesce(p.forma_solicitada,'')<>'sem_pagamento') OR
             (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo))
    )
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
    SELECT p_canal,p_dia,'pagamento',coalesce(nullif(forma_solicitada,''),'nao_informado'),
      coalesce(max(nullif(forma_solicitada,'')),'Não informado'),count(*)::integer,sum(coalesce(valor_liquido,0))
    FROM vendas_dia GROUP BY coalesce(nullif(forma_solicitada,''),'nao_informado');
    WITH vendas_dia AS (
      SELECT p.* FROM public.pedidos p
      WHERE p.canal='B2C' AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)>=v_inicio
        AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)<v_fim
        AND p.estagio NOT IN ('cancelado','aguardando_pagamento')
        AND ((c.fonte='pedidos_vd' AND p.origem='venda_direta' AND coalesce(p.forma_solicitada,'')<>'sem_pagamento') OR
             (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo))
    )
    INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
    SELECT p_canal,p_dia,'uf',coalesce(nullif(endereco_entrega->>'uf',''),'nao_informada'),
      coalesce(max(nullif(endereco_entrega->>'uf','')),'Não informada'),count(*)::integer,sum(coalesce(valor_liquido,0))
    FROM vendas_dia GROUP BY coalesce(nullif(endereco_entrega->>'uf',''),'nao_informada');
  END IF;

  PERFORM public.fn_bi_venda_periodo_calcular(p_canal,p_dia);
  RETURN jsonb_build_object('ok',true,'canal',p_canal,'dia',p_dia,'fonte',c.fonte);
END; $$;

CREATE OR REPLACE FUNCTION public.fn_bi_venda_periodo_calcular(p_canal text,p_dia date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.bi_canal_dim; v_inicio timestamptz; v_fim timestamptz;
BEGIN
  IF p_dia IS NULL THEN RAISE EXCEPTION 'Dia inválido para o cálculo do Radar.'; END IF;
  SELECT * INTO c FROM public.bi_canal_dim WHERE codigo=p_canal;
  IF NOT FOUND THEN RAISE EXCEPTION 'Canal não cadastrado: %',coalesce(p_canal,'(vazio)'); END IF;
  IF c.fonte='nao_implementado' THEN RAISE EXCEPTION 'Canal ainda não implementado: %',p_canal; END IF;
  IF c.fonte NOT IN ('shopify_loja','shopify_tiktok','pedidos_vd','pedidos_marketplace','consolidado') THEN
    RAISE EXCEPTION 'Fonte de canal desconhecida para %: %',p_canal,c.fonte;
  END IF;
  v_inicio:=p_dia::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_fim:=(p_dia+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';

  IF c.fonte='consolidado' THEN
    WITH agg AS (
      SELECT s.periodo,sum(s.pedidos)::integer pedidos,sum(s.receita_liquida) receita,sum(s.itens)::integer itens
      FROM public.bi_venda_periodo s JOIN public.bi_canal_dim fc ON fc.codigo=s.canal
      WHERE s.dia=p_dia AND fc.consolida_em=p_canal AND fc.ativo AND fc.fonte<>'nao_implementado'
      GROUP BY s.periodo
    )
    INSERT INTO public.bi_venda_periodo(canal,dia,periodo,pedidos,receita_liquida,itens,calculado_em)
    SELECT p_canal,p_dia,d.codigo,coalesce(a.pedidos,0),coalesce(a.receita,0),coalesce(a.itens,0),now()
    FROM public.bi_periodo_dim d LEFT JOIN agg a ON a.periodo=d.codigo
    ON CONFLICT(canal,dia,periodo) DO UPDATE SET pedidos=excluded.pedidos,
      receita_liquida=excluded.receita_liquida,itens=excluded.itens,calculado_em=now();

  ELSIF c.fonte IN ('shopify_loja','shopify_tiktok') THEN
    WITH pagos AS (
      SELECT shopify_id,(extract(hour FROM paid_at AT TIME ZONE 'America/Sao_Paulo')::int/4)::smallint faixa,
        coalesce(total,0)-coalesce(refunded_amount,0) liquida
      FROM public.shopify_pedidos
      WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL
        AND CASE WHEN c.fonte='shopify_tiktok' THEN coalesce(tags,'') ILIKE '%TikTokOrderID:%'
                 ELSE coalesce(tags,'') NOT ILIKE '%TikTokOrderID:%' END
    ), itens AS (
      SELECT p.faixa,sum(coalesce(i.current_quantity,i.quantity,0))::integer qtd
      FROM public.shopify_itens i JOIN pagos p ON p.shopify_id=i.pedido_id GROUP BY p.faixa
    ), agg AS (SELECT faixa,count(*)::integer pedidos,sum(liquida) receita FROM pagos GROUP BY faixa)
    INSERT INTO public.bi_venda_periodo(canal,dia,periodo,pedidos,receita_liquida,itens,calculado_em)
    SELECT p_canal,p_dia,d.codigo,coalesce(a.pedidos,0),coalesce(a.receita,0),coalesce(t.qtd,0),now()
    FROM public.bi_periodo_dim d LEFT JOIN agg a ON a.faixa=d.codigo LEFT JOIN itens t ON t.faixa=d.codigo
    ON CONFLICT(canal,dia,periodo) DO UPDATE SET pedidos=excluded.pedidos,
      receita_liquida=excluded.receita_liquida,itens=excluded.itens,calculado_em=now();

  ELSIF c.fonte IN ('pedidos_vd','pedidos_marketplace') THEN
    IF c.fonte='pedidos_marketplace' AND c.marketplace_codigo IS NULL THEN
      RAISE EXCEPTION 'Canal % sem marketplace_codigo configurado.',p_canal;
    END IF;
    WITH vendas AS (
      SELECT p.id,(extract(hour FROM coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)
          AT TIME ZONE 'America/Sao_Paulo')::int/4)::smallint faixa,coalesce(p.valor_liquido,0) liquida
      FROM public.pedidos p
      WHERE p.canal='B2C' AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)>=v_inicio
        AND coalesce((SELECT min(l.pago_em) FROM public.pagamento_link l
          WHERE c.fonte='pedidos_vd' AND l.pedido_id=p.id AND l.status='pago'),p.recebido_em)<v_fim
        AND p.estagio NOT IN ('cancelado','aguardando_pagamento')
        AND ((c.fonte='pedidos_vd' AND p.origem='venda_direta' AND coalesce(p.forma_solicitada,'')<>'sem_pagamento') OR
             (c.fonte='pedidos_marketplace' AND p.recebido_via='marketplace' AND split_part(p.id_externo,'-',1)=c.marketplace_codigo))
    ), itens AS (
      SELECT v.faixa,sum(coalesce(i.quantidade,0))::integer qtd
      FROM public.pedido_itens i JOIN vendas v ON v.id=i.pedido_id GROUP BY v.faixa
    ), agg AS (SELECT faixa,count(*)::integer pedidos,sum(liquida) receita FROM vendas GROUP BY faixa)
    INSERT INTO public.bi_venda_periodo(canal,dia,periodo,pedidos,receita_liquida,itens,calculado_em)
    SELECT p_canal,p_dia,d.codigo,coalesce(a.pedidos,0),coalesce(a.receita,0),coalesce(t.qtd,0),now()
    FROM public.bi_periodo_dim d LEFT JOIN agg a ON a.faixa=d.codigo LEFT JOIN itens t ON t.faixa=d.codigo
    ON CONFLICT(canal,dia,periodo) DO UPDATE SET pedidos=excluded.pedidos,
      receita_liquida=excluded.receita_liquida,itens=excluded.itens,calculado_em=now();
  ELSE
    RAISE EXCEPTION 'Fonte de canal desconhecida para %: %',p_canal,c.fonte;
  END IF;
  RETURN jsonb_build_object('ok',true,'canal',p_canal,'dia',p_dia,'fonte',c.fonte);
END; $$;

CREATE OR REPLACE FUNCTION public.fn_bi_rotina(p_fechamento boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  hoje date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
  c public.bi_canal_dim;
  n integer:=0;
BEGIN
  FOR c IN SELECT * FROM public.bi_canal_dim
    WHERE ativo AND fonte<>'nao_implementado'
    ORDER BY (fonte='consolidado'),ordem LOOP
    PERFORM public.fn_bi_venda_dia_calcular(c.codigo,hoje-1);
    IF NOT p_fechamento THEN PERFORM public.fn_bi_venda_dia_calcular(c.codigo,hoje); END IF;
    n:=n+1;
  END LOOP;
  PERFORM public.fn_bi_insight_gerar('b2c',CASE WHEN p_fechamento THEN hoje-1 ELSE hoje END);
  RETURN jsonb_build_object('ok',true,'canais',n);
END; $$;
