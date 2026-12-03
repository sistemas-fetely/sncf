SET LOCAL lock_timeout='3s';
CREATE FUNCTION public.fn_bi_venda_dia_calcular(p_canal text,p_dia date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_inicio timestamptz; v_fim timestamptz;
BEGIN
 IF p_canal IS DISTINCT FROM 'b2c' OR p_dia IS NULL THEN RAISE EXCEPTION 'Canal ainda não implementado ou dia inválido.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('bi:'||p_canal||':'||p_dia));
 v_inicio:=p_dia::timestamp AT TIME ZONE 'America/Sao_Paulo'; v_fim:=(p_dia+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
 WITH pagos AS (SELECT * FROM public.shopify_pedidos WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL),
 vendas AS (SELECT count(*)::integer pedidos,coalesce(sum(subtotal),0) bruta,coalesce(sum(discount_amount),0) descontos,coalesce(sum(shipping_cost),0) frete,coalesce(sum(refunded_amount),0) reembolsos,coalesce(sum(coalesce(total,0)-coalesce(refunded_amount,0)),0) liquida FROM pagos),
 quantidades AS (SELECT coalesce(sum(coalesce(i.current_quantity,i.quantity,0)),0)::integer itens FROM public.shopify_itens i JOIN pagos p ON p.shopify_id=i.pedido_id),
 clientes_dia AS (SELECT DISTINCT c.customer_id FROM public.shopify_pedido_cliente c JOIN pagos p ON p.shopify_id=c.shopify_id WHERE c.customer_id IS NOT NULL),
 primeiros AS (SELECT c.customer_id,min((p.paid_at AT TIME ZONE 'America/Sao_Paulo')::date) dia FROM public.shopify_pedido_cliente c JOIN public.shopify_pedidos p ON p.shopify_id=c.shopify_id WHERE p.paid_at IS NOT NULL AND p.cancelled_at IS NULL AND c.customer_id IN(SELECT customer_id FROM clientes_dia) GROUP BY c.customer_id),
 clientes AS (SELECT count(*) FILTER(WHERE dia=p_dia)::integer novos,count(*) FILTER(WHERE dia<p_dia)::integer recorrentes FROM primeiros),
 checks AS (SELECT count(*)::integer total,count(*) FILTER(WHERE completed_at IS NULL)::integer abandonados,coalesce(sum(total_price) FILTER(WHERE completed_at IS NULL),0) valor FROM public.shopify_checkouts WHERE created_at_shopify>=v_inicio AND created_at_shopify<v_fim),
 custos AS (SELECT CASE WHEN count(*)=count(r.cmv) THEN sum(r.cmv) END cmv,CASE WHEN count(*)=count(r.margem_contribuicao) THEN sum(r.margem_contribuicao) END margem FROM pagos p LEFT JOIN public.vw_pedido_rentabilidade r ON upper(r.canal)='B2C' AND r.id_externo='SHP-'||replace(p.order_name,'#','')),
 cancelados AS (SELECT count(*)::integer qtd FROM public.shopify_pedidos WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NOT NULL)
 INSERT INTO public.bi_venda_dia(canal,dia,pedidos,pedidos_cancelados,receita_bruta,descontos,frete_cobrado,reembolsos,receita_liquida,itens,ticket_medio,itens_por_pedido,clientes_novos,clientes_recorrentes,checkouts,checkouts_abandonados,valor_abandonado,cmv,margem_contribuicao,margem_pct,calculado_em)
 SELECT p_canal,p_dia,v.pedidos,z.qtd,v.bruta,v.descontos,v.frete,v.reembolsos,v.liquida,q.itens,v.liquida/nullif(v.pedidos,0),q.itens::numeric/nullif(v.pedidos,0),c.novos,c.recorrentes,k.total,k.abandonados,k.valor,u.cmv,u.margem,u.margem/nullif(v.liquida,0),now() FROM vendas v CROSS JOIN quantidades q CROSS JOIN clientes c CROSS JOIN checks k CROSS JOIN custos u CROSS JOIN cancelados z
 ON CONFLICT(canal,dia) DO UPDATE SET pedidos=excluded.pedidos,pedidos_cancelados=excluded.pedidos_cancelados,receita_bruta=excluded.receita_bruta,descontos=excluded.descontos,frete_cobrado=excluded.frete_cobrado,reembolsos=excluded.reembolsos,receita_liquida=excluded.receita_liquida,itens=excluded.itens,ticket_medio=excluded.ticket_medio,itens_por_pedido=excluded.itens_por_pedido,clientes_novos=excluded.clientes_novos,clientes_recorrentes=excluded.clientes_recorrentes,checkouts=excluded.checkouts,checkouts_abandonados=excluded.checkouts_abandonados,valor_abandonado=excluded.valor_abandonado,cmv=excluded.cmv,margem_contribuicao=excluded.margem_contribuicao,margem_pct=excluded.margem_pct,calculado_em=now();
 DELETE FROM public.bi_venda_segmento_dia WHERE canal=p_canal AND dia=p_dia;
 INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,itens,receita)
 SELECT p_canal,p_dia,'produto',coalesce(nullif(i.sku,''),i.product_name,'sem_codigo'),coalesce(max(i.product_name),max(i.sku),'Sem identificação'),count(DISTINCT p.shopify_id)::integer,sum(coalesce(i.current_quantity,i.quantity,0))::integer,sum(coalesce(i.current_quantity,i.quantity,0)*coalesce(i.unit_price,0)) FROM public.shopify_itens i JOIN public.shopify_pedidos p ON p.shopify_id=i.pedido_id WHERE p.paid_at>=v_inicio AND p.paid_at<v_fim AND p.cancelled_at IS NULL GROUP BY coalesce(nullif(i.sku,''),i.product_name,'sem_codigo');
 INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
 SELECT p_canal,p_dia,'pagamento',coalesce(nullif(payment_method,''),'nao_informado'),coalesce(nullif(payment_method,''),'Não informado'),count(*)::integer,sum(coalesce(total,0)-coalesce(refunded_amount,0)) FROM public.shopify_pedidos WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL GROUP BY coalesce(nullif(payment_method,''),'nao_informado');
 INSERT INTO public.bi_venda_segmento_dia(canal,dia,tipo,chave,nome,pedidos,receita)
 SELECT p_canal,p_dia,'uf',coalesce(nullif(shipping_province,''),'nao_informada'),coalesce(nullif(shipping_province,''),'Não informada'),count(*)::integer,sum(coalesce(total,0)-coalesce(refunded_amount,0)) FROM public.shopify_pedidos WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL GROUP BY coalesce(nullif(shipping_province,''),'nao_informada');
 RETURN jsonb_build_object('ok',true,'canal',p_canal,'dia',p_dia);
END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_venda_dia_calcular(text,date) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_venda_dia_calcular(text,date) TO service_role;
CREATE FUNCTION public.fn_bi_venda_dia_recalcular(p_canal text,p_de date,p_ate date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE d date; n integer:=0; BEGIN IF p_de IS NULL OR p_ate IS NULL OR p_ate<p_de OR p_ate-p_de>366 THEN RAISE EXCEPTION 'Escolha um período de até 367 dias.'; END IF; FOR d IN SELECT generate_series(p_de::timestamp,p_ate::timestamp,'1 day')::date LOOP PERFORM public.fn_bi_venda_dia_calcular(p_canal,d); n:=n+1; END LOOP; RETURN jsonb_build_object('ok',true,'dias',n); END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_venda_dia_recalcular(text,date,date) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_venda_dia_recalcular(text,date,date) TO service_role;
CREATE FUNCTION public.fn_bi_metrica_valor(p_dia public.bi_venda_dia,p_metrica text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_metrica='taxa_abandono' THEN p_dia.checkouts_abandonados::numeric/nullif(p_dia.checkouts,0) ELSE (to_jsonb(p_dia)->>p_metrica)::numeric END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_metrica_valor(public.bi_venda_dia,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_metrica_valor(public.bi_venda_dia,text) TO service_role;
CREATE FUNCTION public.fn_bi_formatar(p_valor numeric,p_formato text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN p_valor IS NULL THEN 'não apurado' WHEN p_formato='moeda' THEN 'R$ '||replace(replace(replace(to_char(p_valor,'FM999G999G999G990D00'),',','@'),'.',','),'@','.') WHEN p_formato='percentual' THEN replace(to_char(p_valor*100,'FM990D0'),'.',',')||'%' WHEN p_formato='inteiro' THEN to_char(p_valor,'FM999999990') ELSE replace(to_char(p_valor,'FM999990D00'),'.',',') END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_formatar(numeric,text) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_formatar(numeric,text) TO service_role;
CREATE FUNCTION public.fn_bi_regra_dispara(p_regra public.bi_regra_alerta,p_valor numeric,p_comparacao numeric,p_dia date,p_agora timestamptz DEFAULT now()) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT CASE WHEN p_regra.operador='zero_14h' THEN p_dia=(p_agora AT TIME ZONE 'America/Sao_Paulo')::date AND (p_agora AT TIME ZONE 'America/Sao_Paulo')::time>='14:00' AND p_valor=0 WHEN p_valor IS NULL OR p_comparacao IS NULL THEN false WHEN p_regra.desvio_pp IS NOT NULL THEN CASE WHEN p_regra.operador='menor' THEN p_valor<p_comparacao+p_regra.desvio_pp/100 ELSE p_valor>p_comparacao+p_regra.desvio_pp/100 END WHEN p_comparacao=0 THEN p_regra.operador='maior' AND p_valor>0 ELSE CASE WHEN p_regra.operador='menor' THEN p_valor<p_comparacao*(1+p_regra.desvio_pct/100) ELSE p_valor>p_comparacao*(1+p_regra.desvio_pct/100) END END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_regra_dispara(public.bi_regra_alerta,numeric,numeric,date,timestamptz) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_regra_dispara(public.bi_regra_alerta,numeric,numeric,date,timestamptz) TO service_role;
CREATE FUNCTION public.fn_bi_insight_gerar(p_canal text,p_dia date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE d public.bi_venda_dia; anterior public.bi_venda_dia; r public.bi_regra_alerta; v numeric; c numeric; variacao numeric; formato text; texto text; inicio date:=date_trunc('month',p_dia)::date; fim date:=(date_trunc('month',p_dia)+interval '1 month-1 day')::date; n integer:=0;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('bi:'||p_canal||':'||p_dia));
 SELECT * INTO d FROM public.bi_venda_dia WHERE canal=p_canal AND dia=p_dia; IF NOT FOUND THEN RAISE EXCEPTION 'Calcule o dia antes de gerar a história.'; END IF;
 SELECT * INTO anterior FROM public.bi_venda_dia WHERE canal=p_canal AND dia=p_dia-7;
 DELETE FROM public.bi_insight WHERE canal=p_canal AND dia=p_dia;
 variacao:=100*(d.receita_liquida-anterior.receita_liquida)/nullif(anterior.receita_liquida,0);
 INSERT INTO public.bi_insight(canal,dia,tipo,severidade,metrica,titulo,texto,valor,valor_comparacao,variacao_pct) VALUES(p_canal,p_dia,'mudanca','info','receita_liquida','O dia em perspectiva','A loja vendeu '||public.fn_bi_formatar(d.receita_liquida,'moeda')||' em '||d.pedidos||' pedidos, com ticket médio de '||public.fn_bi_formatar(d.ticket_medio,'moeda')||'. Na mesma semana anterior: '||public.fn_bi_formatar(anterior.receita_liquida,'moeda')||', '||coalesce(anterior.pedidos::text,'não apurado')||' pedidos e ticket de '||public.fn_bi_formatar(anterior.ticket_medio,'moeda')||'.',d.receita_liquida,anterior.receita_liquida,variacao);
 FOR r IN SELECT * FROM public.bi_regra_alerta WHERE ativo AND (canal IS NULL OR canal=p_canal) ORDER BY codigo LOOP
 v:=public.fn_bi_metrica_valor(d,r.metrica); c:=NULL;
 IF r.janela='mesmo_dia_semana_28d' THEN SELECT avg(public.fn_bi_metrica_valor(b,r.metrica)) INTO c FROM public.bi_venda_dia b WHERE canal=p_canal AND dia BETWEEN p_dia-28 AND p_dia-1 AND extract(isodow FROM dia)=extract(isodow FROM p_dia);
 ELSIF r.janela='media_28d' THEN SELECT avg(public.fn_bi_metrica_valor(b,r.metrica)) INTO c FROM public.bi_venda_dia b WHERE canal=p_canal AND dia BETWEEN p_dia-28 AND p_dia-1;
 ELSIF r.janela='mm7_vs_mm28' THEN SELECT avg(public.fn_bi_metrica_valor(b,r.metrica)) FILTER(WHERE dia>=p_dia-6),avg(public.fn_bi_metrica_valor(b,r.metrica)) INTO v,c FROM public.bi_venda_dia b WHERE canal=p_canal AND dia BETWEEN p_dia-27 AND p_dia;
 ELSE
 SELECT coalesce(sum(receita_liquida),0) INTO v FROM public.bi_venda_dia WHERE canal=p_canal AND dia BETWEEN inicio AND p_dia;
 SELECT v+coalesce(avg(receita_liquida),0)*(fim-p_dia) INTO v FROM public.bi_venda_dia WHERE canal=p_canal AND dia BETWEEN p_dia-6 AND p_dia;
 SELECT sum(receita_liquida) INTO c FROM public.bi_venda_dia WHERE canal=p_canal AND dia>=inicio-interval '1 month' AND dia<inicio;
 END IF;
 IF public.fn_bi_regra_dispara(r,v,c,p_dia) THEN
 SELECT m.formato INTO formato FROM public.bi_metrica_dim m WHERE codigo=r.metrica;
 variacao:=100*(v-c)/nullif(c,0);
 texto:=replace(replace(replace(r.texto_modelo,'{valor}',public.fn_bi_formatar(v,formato)),'{comparacao}',public.fn_bi_formatar(c,formato)),'{variacao}',CASE WHEN variacao IS NULL THEN 'sem base de comparação' ELSE public.fn_bi_formatar(variacao/100,'percentual') END);
 INSERT INTO public.bi_insight(canal,dia,tipo,severidade,regra_id,metrica,titulo,texto,valor,valor_comparacao,variacao_pct) VALUES(p_canal,p_dia,CASE WHEN r.codigo='receita_destaque' THEN 'destaque' WHEN r.severidade IN('atencao','critico') THEN 'atencao' ELSE 'tendencia' END,r.severidade,r.id,r.metrica,r.titulo_modelo,texto,v,c,variacao); n:=n+1;
 END IF;
 END LOOP;
 RETURN jsonb_build_object('ok',true,'insights',n+1);
END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_insight_gerar(text,date) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_insight_gerar(text,date) TO service_role;
CREATE FUNCTION public.fn_bi_rotina(p_fechamento boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE hoje date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date; BEGIN PERFORM public.fn_bi_venda_dia_calcular('b2c',hoje-1); IF p_fechamento THEN PERFORM public.fn_bi_insight_gerar('b2c',hoje-1); ELSE PERFORM public.fn_bi_venda_dia_calcular('b2c',hoje); PERFORM public.fn_bi_insight_gerar('b2c',hoje); END IF; RETURN jsonb_build_object('ok',true); END; $$;
REVOKE ALL ON FUNCTION public.fn_bi_rotina(boolean) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.fn_bi_rotina(boolean) TO service_role;