SET LOCAL lock_timeout = '3s';
DO $$ DECLARE v text; a text := 'update public.pedidos set alerta_logistica=null where id=p_pedido_id;'; BEGIN
v := pg_get_functiondef('public.declarar_cancelamento(uuid,text,text,jsonb,text,text,boolean)'::regprocedure);
IF strpos(v,a)=0 THEN RAISE EXCEPTION 'Âncora limpeza ausente'; END IF;
v := replace(v,a,'update public.pedidos set alerta_logistica=null, atencao_nivel=null, atencao_motivo=null, atencao_em=null, atencao_por=null where id=p_pedido_id;'); EXECUTE v; END $$;