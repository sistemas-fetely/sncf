SET LOCAL lock_timeout = '3s';
DO $patch$
DECLARE v text; antigo text;
BEGIN
  v := pg_get_functiondef('public.fn_pedido_momento(uuid)'::regprocedure);
  antigo := '  if v_p.canal = ''interno'' then';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora canal ausente'; END IF;
  v := replace(v, antigo, $s$  if v_p.recebido_via = 'marketplace' then
    v_canal := 'marketplace';
  elsif v_p.canal = 'interno' then$s$);
  antigo := '    when v_estagio = ''devolvido'' then ''em_retorno''';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora momento ausente'; END IF;
  v := replace(v, antigo, $s$    when v_canal = 'marketplace' and (v_p.entregue_em is not null or v_estagio = 'entregue'
      or exists (select 1 from public.vw_pedido_rastreio_vigente r where r.pedido_id=p_pedido_id and r.entregue)
      or exists (select 1 from public.transp_rastreio_nf r where r.pedido_id=p_pedido_id and r.data_entrega is not null)) then 'entregue'
    when v_canal = 'marketplace' then 'pre_nf_livre'
    when v_estagio = 'devolvido' then 'em_retorno'$s$);
  antigo := '    ''canal_devolucao'', v_canal, ''estagio'', v_estagio,';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora rótulo ausente'; END IF;
  v := replace(v, antigo, $s$    'canal_devolucao', v_canal, 'estagio', v_estagio,
    'canal_rotulo', case when v_canal='marketplace' then
      (select ml.nome from public.bling_pedido_fila_mkt f join public.marketplace_loja ml on ml.codigo=f.marketplace_codigo where f.pedido_id=p_pedido_id order by f.criado_em desc limit 1) end,$s$);
  EXECUTE v;

  v := pg_get_functiondef('public.cancelar_pedido(uuid,text,boolean)'::regprocedure);
  antigo := '  IF v_estagio_atual IN (''em_transporte'', ''entregue'') THEN';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora trava ausente'; END IF;
  v := replace(v, antigo, $s$  IF v_estagio_atual IN ('em_transporte', 'entregue') AND NOT (
    EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id=p_pedido_id AND p.recebido_via='marketplace' AND p.entregue_em IS NULL AND p.estagio <> 'entregue')
    AND NOT EXISTS (SELECT 1 FROM public.vw_pedido_rastreio_vigente r WHERE r.pedido_id=p_pedido_id AND r.entregue)
    AND NOT EXISTS (SELECT 1 FROM public.transp_rastreio_nf r WHERE r.pedido_id=p_pedido_id AND r.data_entrega IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public.nfs_emitidas n WHERE n.pedido_venda_id=p_pedido_id AND n.tipo='saida' AND n.situacao IS DISTINCT FROM 'cancelada')
  ) THEN$s$);
  EXECUTE v;

  v := pg_get_functiondef('public.declarar_cancelamento(uuid,text,text,jsonb,text,text,boolean)'::regprocedure);
  antigo := '  m := public.fn_pedido_momento(p_pedido_id);';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora lock ausente'; END IF;
  v := replace(v, antigo, $s$  -- Serializa declaração e nova leitura do estado antes da execução.
  if not p_dry_run then perform 1 from public.pedidos where id=p_pedido_id for update; end if;
  m := public.fn_pedido_momento(p_pedido_id);$s$);
  antigo := '  -- 2) itens (parcial), conferidos contra a NF de saída — só se a esteira cabe';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora fiscal ausente'; END IF;
  v := replace(v, antigo, $s$  if v_canal='marketplace' and v_momento <> 'entregue'
     and exists (select 1 from public.nfs_emitidas n where n.pedido_venda_id=p_pedido_id and n.tipo='saida' and n.situacao is distinct from 'cancelada') then
    v_pend := v_pend || 'Cancele a NF no Bling antes'::text;
  end if;
  -- 2) itens (parcial), conferidos contra a NF de saída — só se a esteira cabe$s$);
  v := replace(v, '  if v_rpc = ''cancelar_pedido'' and (m->>''xpm_enviado'')::boolean then', '  if v_canal <> ''marketplace'' and v_rpc = ''cancelar_pedido'' and (m->>''xpm_enviado'')::boolean then');
  antigo := '  v_fiscal := case when v_momento';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora aviso ausente'; END IF;
  v := replace(v, antigo, $s$  if v_canal='marketplace' and v_rpc='cancelar_pedido' and exists (
    select 1 from public.pedidos p join public.xpm_expedicao x on x.codigo=p.xpm_expedicao_codigo where p.id=p_pedido_id and x.quantidade_volumes>0) then
    v_complementares := v_complementares || 'xpm_cancelamento_manual'::text;
    v_nota := ' XPM: cancelar a expedição e devolver o volume ao estoque';
  end if;
  v_fiscal := case when v_momento$s$);
  antigo := '    when ''registrar_devolucao_b2c'' then';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora DEV-MKT ausente'; END IF;
  v := replace(v, antigo, $s$    when 'registrar_devolucao_marketplace' then
      v_res := public.registrar_devolucao_marketplace(p_pedido_id,p_motivo,p_motivo_codigo,coalesce(p_desfecho,'nenhum'),
        case when p_tipo='parcial' then v_valor end,null,case when p_tipo='parcial' then v_itens end);
    when 'registrar_devolucao_b2c' then$s$);
  antigo := '  return jsonb_build_object(''ok'', true, ''executado'', true,';
  IF strpos(v,antigo)=0 THEN RAISE EXCEPTION 'Âncora evento ausente'; END IF;
  v := replace(v, antigo, $s$  if v_canal='marketplace' and v_rpc='cancelar_pedido' then
    update public.pedidos set alerta_logistica=null where id=p_pedido_id;
    insert into public.pedido_eventos(pedido_id,tipo_evento,estagio_anterior,estagio_novo,descricao,operador_id,automatico,metadata)
    values(p_pedido_id,'cancelado',m->>'estagio','cancelado',p_motivo || coalesce(v_nota,''),auth.uid(),false,
      jsonb_build_object('fonte','declarar_cancelamento_marketplace','motivo',p_motivo,
        'nfs_canceladas',(select jsonb_agg(jsonb_build_object('id',n.id,'numero',n.numero,'situacao',n.situacao)) from public.nfs_emitidas n where n.pedido_venda_id=p_pedido_id and n.tipo='saida' and n.situacao='cancelada'),
        'rastreio',(select jsonb_agg(jsonb_build_object('codigo',r.codigo_rastreio,'status',r.status_atual)) from public.vw_pedido_rastreio_vigente r where r.pedido_id=p_pedido_id),
        'xpm_aviso',nullif(btrim(v_nota),'')));
  end if;
  return jsonb_build_object('ok', true, 'executado', true,$s$);
  EXECUTE v;
END $patch$;
INSERT INTO public.cancelamento_esteira(canal,momento,tipo,esteira,rotulo,permitido,implementado,rpc_alvo,o_que_acontece,ativo)
VALUES
('marketplace','pre_nf_livre','total','cancelar_marketplace_nao_entregue','Cancelar marketplace — não entregue',true,true,'cancelar_pedido','Cancela somente no SNCF, sem devolução. A NF deve estar cancelada ou inexistente. Reembolso e ações externas são tratados pelo operador na plataforma.',true),
('marketplace','entregue','total','devolucao_marketplace_total','Devolução marketplace (DEV-MKT)',true,true,'registrar_devolucao_marketplace','Abre DEV-MKT para retorno físico e conferência. O marketplace trata o reembolso ao cliente.',true),
('marketplace','entregue','parcial','devolucao_marketplace_parcial','Devolução marketplace parcial (DEV-MKT)',true,true,'registrar_devolucao_marketplace','Abre DEV-MKT somente para os itens declarados. O marketplace trata o reembolso ao cliente.',true)
ON CONFLICT (canal,momento,tipo) DO UPDATE SET esteira=excluded.esteira,rotulo=excluded.rotulo,permitido=excluded.permitido,implementado=excluded.implementado,rpc_alvo=excluded.rpc_alvo,o_que_acontece=excluded.o_que_acontece,ativo=excluded.ativo;