SET LOCAL lock_timeout = '3s';
INSERT INTO public.cancelamento_momento(codigo,rotulo,descricao,ordem,ativo) VALUES ('marketplace_nao_entregue','Marketplace · não entregue','Cancelamento local de marketplace sem entrega confirmada; NF de saída cancelada ou inexistente.',7,true) ON CONFLICT(codigo) DO NOTHING;
INSERT INTO public.cancelamento_esteira(canal,momento,tipo,esteira,rotulo,permitido,implementado,rpc_alvo,o_que_acontece,ativo)
SELECT canal,'marketplace_nao_entregue',tipo,esteira,rotulo,permitido,implementado,rpc_alvo,o_que_acontece,ativo FROM public.cancelamento_esteira WHERE canal='marketplace' AND momento='pre_nf_livre'
ON CONFLICT(canal,momento,tipo) DO NOTHING;
DO $$ DECLARE v text; a text := 'when v_canal = ''marketplace'' then ''pre_nf_livre'''; BEGIN
v:=pg_get_functiondef('public.fn_pedido_momento(uuid)'::regprocedure);
IF strpos(v,a)=0 THEN RAISE EXCEPTION 'Âncora momento marketplace ausente'; END IF;
v:=replace(v,a,'when v_canal = ''marketplace'' then ''marketplace_nao_entregue'''); EXECUTE v; END $$;