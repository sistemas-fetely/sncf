SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_tiktok_status_preview(p_arquivo text,p_pedidos jsonb,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  r jsonb; v_item jsonb; v_ped record; v_dev record; v_rastreio record;
  v_order text; v_estado text; v_pid uuid; v_encontrado boolean;
  v_mudancas text[]; v_sugerir boolean; v_avancar boolean; v_ordem_atual integer; v_ordem_transporte integer;
  v_qtd numeric; v_refund numeric; v_rastreio_novo text; v_rastreio_atual text;
  v_total integer:=0; v_casados integer:=0; v_sem integer:=0; v_alterados integer:=0;
  v_itens jsonb:='[]'::jsonb; v_existente record;
BEGIN
  IF auth.uid() IS NULL OR public.nivel_do_usuario(auth.uid())<4 THEN RAISE EXCEPTION 'Você não tem permissão para importar relatórios do TikTok.'; END IF;
  IF nullif(btrim(coalesce(p_arquivo,'')),'') IS NULL OR nullif(btrim(coalesce(p_sha,'')),'') IS NULL THEN RAISE EXCEPTION 'Arquivo e hash são obrigatórios.'; END IF;
  IF jsonb_typeof(p_pedidos)<>'array' OR jsonb_array_length(p_pedidos)=0 OR jsonb_array_length(p_pedidos)>5000 THEN RAISE EXCEPTION 'A planilha deve conter entre 1 e 5000 pedidos agregados.'; END IF;

  SELECT * INTO v_existente FROM public.tiktok_status_importacao WHERE arquivo_sha256=p_sha;
  IF FOUND THEN
    RETURN jsonb_build_object('ok',true,'ja_importado',true,'importacao_id',v_existente.id,
      'total',v_existente.linhas_lidas,'casados',v_existente.linhas_novas,'nao_encontrados',v_existente.linhas_sem_pedido,
      'alterados',v_existente.linhas_atualizadas,'status',v_existente.status,
      'pedidos',coalesce((SELECT jsonb_agg(jsonb_build_object('order_id',l.order_id,'pedido_id',l.pedido_id,
        'status',l.status_original,'substatus',l.substatus_original,'estado_canonico',l.estado_canonico,
        'encontrado',l.pedido_id IS NOT NULL,'mudancas',coalesce(l.resultado->'mudancas','[]'::jsonb),
        'erro',l.resultado->>'erro','id_externo',p.id_externo) ORDER BY l.order_id) FROM public.tiktok_status_importacao_linha l LEFT JOIN public.pedidos p ON p.id=l.pedido_id WHERE l.importacao_id=v_existente.id),'[]'::jsonb));
  END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(p_pedidos) LOOP
    v_total:=v_total+1;
    v_order:=nullif(btrim(coalesce(r->>'order_id','')),'');
    IF v_order IS NULL THEN RAISE EXCEPTION 'Há pedido agregado sem Order ID.'; END IF;
    v_qtd:=coalesce((SELECT sum(coalesce(nullif(s->>'qtd_devolvida','')::numeric,0)) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r->'skus')='array' THEN r->'skus' ELSE '[]'::jsonb END) s),0);
    v_refund:=coalesce(nullif(r->>'valor_reembolsado','')::numeric,0);
    v_estado:=public.fn_tiktok_status_estado(r->>'status',r->>'substatus',r->>'tipo_cancel_devolucao',v_qtd,v_refund);
    v_rastreio_novo:=nullif(btrim(coalesce(r->>'rastreio','')),'');
    v_pid:=NULL; v_encontrado:=false; v_mudancas:='{}'; v_sugerir:=false; v_avancar:=false; v_rastreio_atual:=NULL;
    SELECT p.id,p.id_externo,p.estagio,p.canal,p.nf_numero,p.xpm_expedicao_codigo,p.xpm_enviado_em,p.entregue_em
      INTO v_ped FROM public.bling_pedido_fila_mkt f JOIN public.pedidos p ON p.id=f.pedido_id
     WHERE f.marketplace_codigo='TIK' AND f.numero_loja=v_order AND f.pedido_id IS NOT NULL
     ORDER BY f.criado_em DESC LIMIT 1;
    IF FOUND THEN
      v_pid:=v_ped.id; v_encontrado:=true; v_casados:=v_casados+1;
      SELECT r0.codigo_rastreio,r0.servico INTO v_rastreio FROM public.vw_pedido_rastreio_vigente r0
       WHERE r0.pedido_id=v_pid ORDER BY r0.atualizado_em DESC NULLS LAST LIMIT 1;
      v_rastreio_atual:=v_rastreio.codigo_rastreio;
      SELECT d.id,d.numero INTO v_dev FROM public.devolucao d
       WHERE d.pedido_id=v_pid AND d.canal='marketplace' AND d.status<>'cancelada' ORDER BY d.criado_em DESC LIMIT 1;

      IF v_rastreio_novo IS NOT NULL AND v_rastreio_atual IS NULL THEN
        v_mudancas:=array_append(v_mudancas,format('Registrar rastreio %s%s.',v_rastreio_novo,CASE WHEN nullif(btrim(coalesce(r->>'transportadora','')),'') IS NOT NULL THEN ' · '||(r->>'transportadora') ELSE '' END));
      ELSIF v_rastreio_novo IS NOT NULL AND v_rastreio_atual IS NOT NULL AND v_rastreio_novo<>v_rastreio_atual THEN
        v_mudancas:=array_append(v_mudancas,format('Alerta: rastreio divergente (SNCF %s · TikTok %s), sem sobrescrever.',v_rastreio_atual,v_rastreio_novo));
      END IF;
      IF v_estado='em_transito' THEN
        v_ordem_atual:=coalesce((SELECT c.ordem FROM public.pedido_estagio_canal c WHERE c.canal=v_ped.canal AND c.estagio=v_ped.estagio),0);
        v_ordem_transporte:=coalesce((SELECT c.ordem FROM public.pedido_estagio_canal c WHERE c.canal=v_ped.canal AND c.estagio='em_transporte'),0);
        v_avancar:=v_ordem_transporte>v_ordem_atual;
        IF v_avancar THEN v_mudancas:=array_append(v_mudancas,'Avançar o estágio para em_transporte pela transição oficial.'); END IF;
      ELSIF v_estado='entregue' THEN
        IF v_ped.entregue_em IS NULL THEN v_mudancas:=array_append(v_mudancas,'Marcar entregue pelo rastreio com fonte tiktok_planilha.'); END IF;
      ELSIF v_estado='cancelado' THEN
        v_mudancas:=array_append(v_mudancas,'Gerar alerta “Cancelado no TikTok — conferir NF/XPM”; não cancelar automaticamente.');
        v_sugerir:=nullif(btrim(coalesce(v_ped.nf_numero,'')),'') IS NULL AND nullif(btrim(coalesce(v_ped.xpm_expedicao_codigo,'')),'') IS NULL;
        IF v_sugerir THEN v_mudancas:=array_append(v_mudancas,'Sugerir cancelamento na gaveta: ainda não há NF nem XPM.'); END IF;
      ELSIF v_estado='devolucao' THEN
        IF v_dev.id IS NOT NULL THEN v_mudancas:=array_append(v_mudancas,format('Atualizar status/valor reembolsado na devolução %s.',v_dev.numero));
        ELSE v_mudancas:=array_append(v_mudancas,'Gerar alerta “Devolução aberta no TikTok — declarar devolução”; não criar automaticamente.'); END IF;
      END IF;
      IF v_estado NOT IN ('sem_efeito','em_transito','entregue','cancelado','devolucao') THEN v_mudancas:=array_append(v_mudancas,'Status/substatus sem de-para na dimensão; gravar apenas o snapshot.'); END IF;
    ELSE v_sem:=v_sem+1; v_mudancas:=array_append(v_mudancas,'Pedido TIK não encontrado pela fila; nenhum efeito.');
    END IF;
    IF v_encontrado AND array_length(v_mudancas,1)>0 AND NOT (array_length(v_mudancas,1)=1 AND v_mudancas[1] LIKE 'Status/substatus sem de-para%') THEN v_alterados:=v_alterados+1; END IF;
    v_item:=jsonb_build_object(
      'order_id',v_order,'package_id',r->>'package_id','status',r->>'status','substatus',r->>'substatus','estado_canonico',v_estado,
      'tipo_cancel_devolucao',r->>'tipo_cancel_devolucao','skus',coalesce(r->'skus','[]'::jsonb),
      'valor_pedido',nullif(r->>'valor_pedido','')::numeric,'valor_reembolsado',nullif(r->>'valor_reembolsado','')::numeric,
      'cancelado_por',r->>'cancelado_por','cancel_motivo',r->>'cancel_motivo',
      'criado_em',r->>'criado_em','pago_em',r->>'pago_em','rts_em',r->>'rts_em','enviado_em',r->>'enviado_em',
      'entregue_em',r->>'entregue_em','cancelado_em',r->>'cancelado_em','rastreio',v_rastreio_novo,
      'transportadora',r->>'transportadora','status_nf',r->>'status_nf',
      'pedido_id',v_pid,'id_externo',CASE WHEN v_encontrado THEN v_ped.id_externo END,'estagio_atual',CASE WHEN v_encontrado THEN v_ped.estagio END,
      'rastreio_atual',v_rastreio_atual,'devolucao_id',v_dev.id,'devolucao_numero',v_dev.numero,
      'encontrado',v_encontrado,'mudancas',to_jsonb(v_mudancas),'sugerir_cancelamento',v_sugerir,'avancar_transporte',v_avancar);
    v_itens:=v_itens||jsonb_build_array(v_item);
  END LOOP;
  RETURN jsonb_build_object('ok',true,'ja_importado',false,'total',v_total,'casados',v_casados,'nao_encontrados',v_sem,'alterados',v_alterados,'pedidos',v_itens);
END;
$$;


DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='fn_tiktok_status_preview' AND pg_get_function_identity_arguments(p.oid)='p_arquivo text, p_pedidos jsonb, p_sha text') THEN RAISE EXCEPTION 'Âncora fn_tiktok_status_preview mudou'; END IF; END $$;
