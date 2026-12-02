SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_substituir(p_devolucao_id uuid, p_nf_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; o record; n record; p record; cd record; v_sub jsonb; v_com int; v_fila uuid; v_estagio text;
BEGIN
 SELECT * INTO d FROM devolucao WHERE id=p_devolucao_id FOR UPDATE;
 IF d.id IS NULL OR d.finalidade<>'devolucao' OR d.desfecho<>'reenvio' OR d.canal<>'b2c' THEN RAISE EXCEPTION 'Devolução sem reenvio B2C.'; END IF;
 IF d.nf_substituta_id=p_nf_id AND d.reenvio_status IN ('enviando','concluido') THEN RETURN jsonb_build_object('ok',true,'ja_roteado',true); END IF;
 IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução encerrada ou cancelada.'; END IF;
 SELECT * INTO o FROM nfs_emitidas WHERE id=d.nf_original_id;
 SELECT * INTO n FROM nfs_emitidas WHERE id=p_nf_id;
 IF n.id IS NULL OR n.situacao IS DISTINCT FROM 'autorizada' THEN RAISE EXCEPTION 'NF de reenvio ainda não autorizada.'; END IF;
 SELECT * INTO cd FROM centro_distribuicao WHERE nullif(cnpj_emitente,'') IS NOT NULL AND regexp_replace(cnpj_emitente,'\D','','g')=regexp_replace(coalesce(n.emitente_cnpj,''),'\D','','g') ORDER BY codigo LIMIT 1;
 IF cd.id IS NULL OR cd.rota_expedicao_b2c IS NULL THEN RAISE EXCEPTION 'CD emitente sem rota de expedição B2C configurada.'; END IF;
 IF d.centro_nf_nova IS NOT NULL AND d.centro_nf_nova<>cd.codigo THEN RAISE EXCEPTION 'CD da NF autorizada diverge do CD escolhido. Nada roteado.'; END IF;
 SELECT * INTO p FROM pedidos WHERE id=d.pedido_id FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'Reenvio sem pedido.'; END IF;
 v_sub:=confirmar_substituicao_nf(o.id,n.id,'sync','Reenvio '||d.numero||': '||d.motivo_texto,d.criado_por);
 UPDATE comissao_apuracao SET nf_id=n.id WHERE nf_id=o.id AND NOT EXISTS(SELECT 1 FROM comissao_apuracao x WHERE x.nf_id=n.id); GET DIAGNOSTICS v_com=ROW_COUNT;
 v_estagio:=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'pre_separacao' ELSE 'faturado' END;
 PERFORM set_config('fetely.permite_regressao','on',true); UPDATE pedidos SET nf_numero=n.numero,nf_data=n.data_emissao,estagio=v_estagio,origem_centro_id=cd.id,destino_centro_id=cd.id,area_atual=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'logistica' ELSE 'bling' END,xpm_expedicao_codigo=NULL,xpm_enviado_em=NULL,xpm_envio_erro=NULL WHERE id=p.id; PERFORM set_config('fetely.permite_regressao','off',true);
 IF cd.rota_expedicao_b2c='xpm' THEN
   INSERT INTO xpm_pedido_fila_b2c(nf_id,shopify_id,pedido_id,status) VALUES(n.id,coalesce(n.numero_pedido_loja,d.shopify_pedido_id),p.id,'pendente') ON CONFLICT(nf_id) DO NOTHING RETURNING id INTO v_fila;
 END IF;
 UPDATE devolucao SET nf_substituta_id=n.id,nf_sub_status='autorizada',reenvio_status=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'concluido' ELSE 'enviando' END,reenvio_erro=NULL,reenvio_em=now(),reenvio_xpm_anterior=coalesce(p.xpm_expedicao_codigo,reenvio_xpm_anterior) WHERE id=d.id;
 INSERT INTO pedido_eventos(pedido_id,tipo_evento,estagio_anterior,estagio_novo,descricao,metadata,automatico,ator_tipo,ator_origem) VALUES(p.id,CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'roteado_mesa_sp' ELSE 'devolucao' END,p.estagio,v_estagio,format('%s · NF de reenvio %s substituiu NF %s, sem estorno de estoque. %s',d.numero,n.numero,o.numero,CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'Pedido encaminhado à Mesa de Expedição SP.' ELSE 'Pedido de volta à fila da XPM com nova expedição.' END),jsonb_build_object('devolucao_id',d.id,'finalidade','reenvio','nf_original',o.numero,'nf_reenvio',n.numero,'centro',cd.codigo,'emitente_cnpj',n.emitente_cnpj,'substituicao',v_sub,'comissao_repontada',v_com,'regressao_liberada',format('Regressão de estágio liberada pelo reenvio da devolução %s',d.numero),'expedicao_anterior',p.xpm_expedicao_codigo,'fila_b2c_id',v_fila),true,'sistema','fn_devolucao_reenvio_substituir');
 RETURN jsonb_build_object('ok',true,'rota',cd.rota_expedicao_b2c);
END $function$;
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_xpm_registrar(p_nf_id uuid, p_ok boolean, p_erro text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record; v_cod text;
BEGIN
  SELECT * INTO d FROM devolucao WHERE nf_substituta_id = p_nf_id AND finalidade = 'devolucao' AND desfecho = 'reenvio' AND status <> 'cancelada' FOR UPDATE;
  IF d.id IS NULL THEN RETURN jsonb_build_object('ok', true, 'reenvio', false); END IF;
  IF d.reenvio_status = 'concluido' THEN RETURN jsonb_build_object('ok', true, 'ja_concluido', true); END IF;
  IF NOT p_ok THEN
    UPDATE devolucao SET reenvio_status = 'erro', reenvio_erro = left(coalesce(p_erro,'erro sem mensagem'), 1000), reenvio_em = now() WHERE id = d.id;
    RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'erro');
  END IF;
  SELECT xpm_expedicao_codigo INTO v_cod FROM pedidos WHERE id = d.pedido_id;
  IF v_cod IS NULL THEN RAISE EXCEPTION 'Reenvio %: XPM confirmou mas o pedido ficou sem código de expedição.', d.numero; END IF;
  INSERT INTO xpm_nf_fila (nf_id, pedido_id, expedicao_codigo, status)
  VALUES (p_nf_id, d.pedido_id, v_cod, 'aguardando_xpm') ON CONFLICT (nf_id) DO NOTHING;
  -- 02/12/2026 (Flávio): reenvio concluído NÃO encerra a devolução; ela fecha pelo encerramento automático normal.
  UPDATE devolucao SET reenvio_status = 'concluido', reenvio_erro = NULL, reenvio_em = now()
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (d.pedido_id, 'devolucao', format('%s · reenvio enviado à XPM como %s (expedição anterior %s).', d.numero, v_cod, coalesce(d.reenvio_xpm_anterior,'—')),
          jsonb_build_object('devolucao_id', d.id, 'finalidade', 'reenvio', 'expedicao_codigo', v_cod), true);
  RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'concluido', 'expedicao_codigo', v_cod);
END $function$;