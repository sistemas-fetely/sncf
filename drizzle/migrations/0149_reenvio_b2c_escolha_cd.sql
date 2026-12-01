SET LOCAL lock_timeout = '3s';
ALTER TABLE public.centro_distribuicao ADD COLUMN rota_expedicao_b2c text;
ALTER TABLE public.centro_distribuicao ADD CONSTRAINT centro_rota_expedicao_b2c_chk CHECK (rota_expedicao_b2c IN ('xpm','mesa_sp'));
UPDATE public.centro_distribuicao SET rota_expedicao_b2c = CASE codigo WHEN 'XPM-SC' THEN 'xpm' WHEN 'SITE-SP' THEN 'mesa_sp' END WHERE codigo IN ('XPM-SC','SITE-SP');
ALTER TABLE public.devolucao ADD COLUMN nf_sub_descarte_token uuid;
COMMENT ON COLUMN public.centro_distribuicao.rota_expedicao_b2c IS 'Destination of authorized B2C resend NFs; configured per issuer, never inferred from names.';
COMMENT ON COLUMN public.devolucao.nf_sub_descarte_token IS 'Exclusive remote draft deletion lease; local NF references clear only after confirmed Bling deletion.';
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_cd(p_devolucao_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT coalesce(d.centro_nf_nova,CASE WHEN coalesce(d.nf_sub_status,'') NOT IN ('rascunho','autorizada','gerando') THEN retorno.codigo END,original.codigo)
 FROM devolucao d LEFT JOIN centro_distribuicao retorno ON retorno.id=d.destino_retorno LEFT JOIN nfs_emitidas nf ON nf.id=d.nf_original_id
 LEFT JOIN LATERAL (SELECT cd.codigo FROM centro_distribuicao cd WHERE nullif(cd.cnpj_emitente,'') IS NOT NULL AND regexp_replace(cd.cnpj_emitente,'\D','','g')=regexp_replace(coalesce(nf.emitente_cnpj,''),'\D','','g') ORDER BY cd.codigo LIMIT 1) original ON true WHERE d.id=p_devolucao_id;
$$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_cd(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_cd(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_cd_info(p_devolucao_id uuid,p_centro text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE d record; v_centro text; v_itens jsonb; v_cds jsonb; v_saldo jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT usuario_tem_acao('acao.pedido_devolver') THEN RAISE EXCEPTION 'Sem permissão para devoluções (acao.pedido_devolver).' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM devolucao WHERE id=p_devolucao_id;
 IF d.id IS NULL OR d.finalidade<>'devolucao' OR d.desfecho<>'reenvio' OR d.canal<>'b2c' THEN RAISE EXCEPTION 'Devolução sem reenvio B2C.'; END IF;
 v_centro:=coalesce(p_centro,fn_devolucao_reenvio_cd(d.id));
 SELECT coalesce(jsonb_agg(jsonb_build_object('codigo',codigo,'nome',nome) ORDER BY ordem,codigo),'[]') INTO v_cds FROM centro_distribuicao WHERE ativo AND nullif(btrim(cnpj_emitente),'') IS NOT NULL AND loja_bling_id IS NOT NULL;
 SELECT coalesce(itens_json,'[]') INTO v_itens FROM nfs_emitidas WHERE id=d.nf_original_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('sku',i.sku,'quantidade',i.qtd,'disponivel',coalesce(e.disponivel,0)) ORDER BY i.sku),'[]') INTO v_saldo FROM (SELECT value->>'codigo' sku,sum((value->>'quantidade')::numeric) qtd FROM jsonb_array_elements(coalesce(v_itens,'[]')) GROUP BY 1) i JOIN centro_distribuicao cd ON cd.codigo=v_centro LEFT JOIN vw_estoque_centro e ON e.centro_id=cd.id AND e.sku=i.sku;
 RETURN jsonb_build_object('ok',true,'centro',v_centro,'centros',v_cds,'saldo',v_saldo,'nf_status',d.nf_sub_status,'descarte_em_andamento',d.nf_sub_descarte_token IS NOT NULL,'encerrada',d.status IN ('encerrada','cancelada'));
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_cd_info(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_cd_info(uuid,text) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_escolher_cd(p_devolucao_id uuid,p_centro text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE d record; cd record; anterior text;
BEGIN
 IF auth.uid() IS NULL OR NOT usuario_tem_acao('acao.pedido_devolver') THEN RAISE EXCEPTION 'Sem permissão para devoluções (acao.pedido_devolver).' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM devolucao WHERE id=p_devolucao_id FOR UPDATE;
 IF d.id IS NULL OR d.finalidade<>'devolucao' OR d.desfecho<>'reenvio' OR d.canal<>'b2c' THEN RAISE EXCEPTION 'Devolução sem reenvio B2C.'; END IF;
 IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução já encerrada ou cancelada.'; END IF;
 IF d.nf_substituta_id IS NOT NULL OR d.nf_sub_status IN ('gerando','rascunho','autorizada') OR d.nf_sub_descarte_token IS NOT NULL THEN RAISE EXCEPTION 'NF de reenvio já % — descarte o rascunho antes de trocar CD; NF autorizada não permite troca.',coalesce(d.nf_sub_status,'vinculada'); END IF;
 SELECT * INTO cd FROM centro_distribuicao WHERE codigo=p_centro AND ativo AND nullif(btrim(cnpj_emitente),'') IS NOT NULL AND loja_bling_id IS NOT NULL;
 IF cd.id IS NULL THEN RAISE EXCEPTION 'CD não ativo ou sem CNPJ emitente/loja Bling.'; END IF;
 anterior:=fn_devolucao_reenvio_cd(d.id);
 IF d.centro_nf_nova IS NOT DISTINCT FROM p_centro THEN RETURN jsonb_build_object('ok',true,'centro',p_centro); END IF;
 UPDATE devolucao SET centro_nf_nova=p_centro,observacao=concat_ws(E'\n',nullif(observacao,''),format('[%s] CD do reenvio: %s → %s (%s), por %s.',to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI'),coalesce(anterior,'não informado'),p_centro,cd.nome,auth.uid())) WHERE id=d.id;
 INSERT INTO pedido_eventos(pedido_id,tipo_evento,descricao,metadata,automatico,operador_id) VALUES(d.pedido_id,'alterado',d.numero||' · CD do reenvio escolhido: '||cd.nome,jsonb_build_object('devolucao_id',d.id,'acao','reenvio_cd','de',anterior,'para',p_centro),false,auth.uid());
 RETURN jsonb_build_object('ok',true,'centro',p_centro);
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_escolher_cd(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_escolher_cd(uuid,text) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_descartar_registrar(p_devolucao_id uuid,p_acao text,p_operador uuid,p_token uuid,p_bling_id bigint DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE d record;
BEGIN
 IF p_operador IS NULL OR NOT usuario_tem_acao('acao.pedido_devolver',p_operador) THEN RAISE EXCEPTION 'Sem permissão para devoluções (acao.pedido_devolver).' USING ERRCODE='42501'; END IF;
 IF p_token IS NULL OR p_acao NOT IN ('iniciar','concluir','falha') THEN RAISE EXCEPTION 'Descarte inválido.'; END IF;
 SELECT * INTO d FROM devolucao WHERE id=p_devolucao_id FOR UPDATE;
 IF d.id IS NULL OR d.finalidade<>'devolucao' OR d.desfecho<>'reenvio' OR d.canal<>'b2c' THEN RAISE EXCEPTION 'Devolução sem reenvio B2C.'; END IF;
 IF d.status IN ('encerrada','cancelada') OR d.nf_substituta_id IS NOT NULL OR d.nf_sub_status IS DISTINCT FROM 'rascunho' THEN RAISE EXCEPTION 'Só rascunho não transmitido pode ser descartado; NF autorizada não permite troca.'; END IF;
 IF p_acao='iniciar' THEN
   IF d.nf_sub_bling_id IS NULL THEN RAISE EXCEPTION 'Rascunho sem ID Bling.'; END IF;
   IF d.nf_sub_descarte_token IS NOT NULL AND d.nf_sub_atualizado_em > now()-interval '10 minutes' THEN RAISE EXCEPTION 'Descarte já em andamento.'; END IF;
   UPDATE devolucao SET nf_sub_descarte_token=p_token,nf_sub_atualizado_em=now() WHERE id=d.id;
 ELSE
   IF d.nf_sub_descarte_token IS DISTINCT FROM p_token OR d.nf_sub_bling_id IS DISTINCT FROM p_bling_id THEN RAISE EXCEPTION 'Rascunho mudou durante o descarte. Nada zerado.'; END IF;
   IF p_acao='concluir' THEN
     UPDATE devolucao SET nf_sub_status=NULL,nf_sub_bling_id=NULL,nf_sub_numero=NULL,nf_sub_erro=NULL,nf_sub_atualizado_em=NULL,nf_sub_descarte_token=NULL,reenvio_status=NULL,reenvio_erro=NULL,observacao=concat_ws(E'\n',nullif(observacao,''),format('Rascunho de reenvio %s (Bling %s) descartado para trocar CD, por %s.',d.nf_sub_numero,d.nf_sub_bling_id,p_operador)) WHERE id=d.id;
     INSERT INTO pedido_eventos(pedido_id,tipo_evento,descricao,metadata,automatico,operador_id) VALUES(d.pedido_id,'alterado',d.numero||' · rascunho descartado no Bling para trocar CD',jsonb_build_object('devolucao_id',d.id,'acao','reenvio_descartar_rascunho','nf_sub_numero',d.nf_sub_numero,'nf_sub_bling_id',d.nf_sub_bling_id),false,p_operador);
   ELSE UPDATE devolucao SET nf_sub_descarte_token=NULL WHERE id=d.id;
   END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'bling_id',d.nf_sub_bling_id,'numero',d.nf_sub_numero);
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_descartar_registrar(uuid,text,uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_descartar_registrar(uuid,text,uuid,uuid,bigint) TO service_role;
DO $patch$
DECLARE s text; ponto text;
BEGIN
 s:=pg_get_functiondef('public.fn_refaturar_dados_nf_substituta(uuid)'::regprocedure);
 ponto:='  -- CORRIGIR-NF-CD (17/11/2026, decisão Flavio, caso PED-2370): CD escolhido na abertura manda no emitente da NF nova.';
 IF strpos(s,ponto)=0 THEN RAISE EXCEPTION 'Payload fiscal mudou; patch recusado.'; END IF;
 s:=replace(s,ponto,'  IF d.finalidade = ''devolucao'' AND d.desfecho = ''reenvio'' THEN d.centro_nf_nova := public.fn_devolucao_reenvio_cd(d.id); END IF;'||E'\n'||ponto);
 EXECUTE s;
 s:=pg_get_functiondef('public.fn_refaturar_nf_sub_registrar(uuid,text,bigint,text,text)'::regprocedure);
 ponto:='  IF p_status = ''gerando'' THEN';
 IF strpos(s,ponto)=0 THEN RAISE EXCEPTION 'Registro fiscal mudou; patch recusado.'; END IF;
 s:=replace(s,ponto,'  IF d.nf_sub_descarte_token IS NOT NULL THEN RAISE EXCEPTION ''Descarte de rascunho em andamento.''; END IF;'||E'\n'||ponto);
 ponto:='    IF d.finalidade = ''devolucao'' THEN PERFORM public.fn_devolucao_reenvio_exigir_pronta(d.id); END IF;';
 IF strpos(s,ponto)=0 THEN RAISE EXCEPTION 'Portão do reenvio mudou; patch recusado.'; END IF;
 s:=replace(s,ponto,ponto||E'\n'||'    IF d.finalidade = ''devolucao'' THEN UPDATE devolucao SET centro_nf_nova = public.fn_devolucao_reenvio_cd(d.id) WHERE id=d.id; END IF;');
 EXECUTE s;
END $patch$;
CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_substituir(p_devolucao_id uuid,p_nf_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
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
 UPDATE pedidos SET nf_numero=n.numero,nf_data=n.data_emissao,estagio=v_estagio,origem_centro_id=cd.id,destino_centro_id=cd.id,area_atual=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'logistica' ELSE 'bling' END,xpm_expedicao_codigo=NULL,xpm_enviado_em=NULL,xpm_envio_erro=NULL WHERE id=p.id;
 IF cd.rota_expedicao_b2c='xpm' THEN
   INSERT INTO xpm_pedido_fila_b2c(nf_id,shopify_id,pedido_id,status) VALUES(n.id,coalesce(n.numero_pedido_loja,d.shopify_pedido_id),p.id,'pendente') ON CONFLICT(nf_id) DO NOTHING RETURNING id INTO v_fila;
 END IF;
 UPDATE devolucao SET nf_substituta_id=n.id,nf_sub_status='autorizada',reenvio_status=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'concluido' ELSE 'enviando' END,reenvio_erro=NULL,reenvio_em=now(),reenvio_xpm_anterior=coalesce(p.xpm_expedicao_codigo,reenvio_xpm_anterior),status=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'encerrada' ELSE status END,encerrado_em=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN now() ELSE encerrado_em END,encerrado_por=CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN coalesce(encerrado_por,d.criado_por) ELSE encerrado_por END WHERE id=d.id;
 INSERT INTO pedido_eventos(pedido_id,tipo_evento,estagio_anterior,estagio_novo,descricao,metadata,automatico,ator_tipo,ator_origem) VALUES(p.id,CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'roteado_mesa_sp' ELSE 'devolucao' END,p.estagio,v_estagio,format('%s · NF de reenvio %s substituiu NF %s, sem estorno de estoque. %s',d.numero,n.numero,o.numero,CASE WHEN cd.rota_expedicao_b2c='mesa_sp' THEN 'Pedido encaminhado à Mesa de Expedição SP; devolução encerrada.' ELSE 'Pedido de volta à fila da XPM com nova expedição.' END),jsonb_build_object('devolucao_id',d.id,'finalidade','reenvio','nf_original',o.numero,'nf_reenvio',n.numero,'centro',cd.codigo,'emitente_cnpj',n.emitente_cnpj,'substituicao',v_sub,'comissao_repontada',v_com,'expedicao_anterior',p.xpm_expedicao_codigo,'fila_b2c_id',v_fila),true,'sistema','fn_devolucao_reenvio_substituir');
 RETURN jsonb_build_object('ok',true,'rota',cd.rota_expedicao_b2c);
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_reenvio_substituir(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_substituir(uuid,uuid) TO service_role;
INSERT INTO public.acao_superficie(rota,arquivo,rotulo,dispara,guarda_atual,risco,permissao_id,origem,observacao) SELECT '/devolucoes','src/components/devolucao/ReenvioDevolucao.tsx',a.rotulo,a.dispara,pc.slug,'MEDIO',pc.id,'reenvio-b2c-cd-2026-12-01','Sem concessão; saldo informativo e descarte confirmado no Bling.' FROM permissoes_catalogo pc CROSS JOIN (VALUES ('CD do reenvio','rpc fn_devolucao_reenvio_escolher_cd'),('Descartar rascunho para trocar CD','edge refaturar-gerar-nf-substituta acao=descartar')) a(rotulo,dispara) WHERE pc.slug='acao.pedido_devolver' AND NOT EXISTS(SELECT 1 FROM acao_superficie s WHERE s.dispara=a.dispara);