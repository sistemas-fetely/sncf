SET LOCAL lock_timeout = '3s';

CREATE TABLE public.tiktok_status_dim (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campo text NOT NULL,
  termo_original text NOT NULL,
  termo_normalizado text NOT NULL,
  estado_canonico text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tiktok_status_dim_campo_check CHECK (campo IN ('status','substatus')),
  CONSTRAINT tiktok_status_dim_estado_check CHECK (estado_canonico IN ('em_transito','entregue','cancelado','devolucao','sem_efeito')),
  CONSTRAINT tiktok_status_dim_unico UNIQUE (campo, termo_normalizado)
);
GRANT SELECT ON public.tiktok_status_dim TO authenticated;
GRANT ALL ON public.tiktok_status_dim TO service_role;
ALTER TABLE public.tiktok_status_dim ENABLE ROW LEVEL SECURITY;
CREATE POLICY tiktok_status_dim_leitura ON public.tiktok_status_dim FOR SELECT TO authenticated USING (true);

INSERT INTO public.tiktok_status_dim (campo,termo_original,termo_normalizado,estado_canonico) VALUES
  ('status','Enviado','enviado','em_transito'),
  ('status','Shipped','shipped','em_transito'),
  ('status','Concluído','concluido','entregue'),
  ('status','Completed','completed','entregue'),
  ('status','Complete','complete','entregue'),
  ('status','Entregue','entregue','entregue'),
  ('status','Delivered','delivered','entregue'),
  ('status','Cancelado','cancelado','cancelado'),
  ('status','Cancelled','cancelled','cancelado'),
  ('status','Canceled','canceled','cancelado'),
  ('status','Devolução','devolucao','devolucao'),
  ('status','Return','return','devolucao'),
  ('status','Returned','returned','devolucao'),
  ('status','Refund','refund','devolucao'),
  ('status','Refunded','refunded','devolucao'),
  ('status','Aguardando envio','aguardando envio','sem_efeito'),
  ('status','Awaiting shipment','awaiting shipment','sem_efeito'),
  ('status','To ship','to ship','sem_efeito'),
  ('status','Processing','processing','sem_efeito'),
  ('status','Pendente','pendente','sem_efeito'),
  ('status','Pending','pending','sem_efeito'),
  ('substatus','Em trânsito','em transito','em_transito'),
  ('substatus','In transit','in transit','em_transito'),
  ('substatus','Shipped','shipped','em_transito'),
  ('substatus','Enviado','enviado','em_transito'),
  ('substatus','Entregue','entregue','entregue'),
  ('substatus','Delivered','delivered','entregue'),
  ('substatus','Concluído','concluido','entregue'),
  ('substatus','Completed','completed','entregue'),
  ('substatus','Cancelado','cancelado','cancelado'),
  ('substatus','Cancelled','cancelled','cancelado'),
  ('substatus','Canceled','canceled','cancelado'),
  ('substatus','Cancellation completed','cancellation completed','cancelado'),
  ('substatus','Devolução','devolucao','devolucao'),
  ('substatus','Return','return','devolucao'),
  ('substatus','Returned','returned','devolucao'),
  ('substatus','Refund','refund','devolucao'),
  ('substatus','Refunded','refunded','devolucao'),
  ('substatus','Aguardando coleta','aguardando coleta','sem_efeito'),
  ('substatus','Awaiting collection','awaiting collection','sem_efeito'),
  ('substatus','Aguardando envio','aguardando envio','sem_efeito'),
  ('substatus','Awaiting shipment','awaiting shipment','sem_efeito'),
  ('substatus','Pending','pending','sem_efeito');

CREATE TABLE public.tiktok_status_importacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  arquivo_nome text NOT NULL,
  arquivo_sha256 text NOT NULL UNIQUE,
  importado_por uuid,
  importado_em timestamptz NOT NULL DEFAULT now(),
  linhas_lidas integer NOT NULL DEFAULT 0,
  linhas_novas integer NOT NULL DEFAULT 0,
  linhas_atualizadas integer NOT NULL DEFAULT 0,
  linhas_sem_pedido integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'processado',
  avisos jsonb NOT NULL DEFAULT '[]'::jsonb,
  erro_detalhe text,
  CONSTRAINT tiktok_status_importacao_status_check CHECK (status IN ('processado','parcial','erro'))
);
GRANT SELECT ON public.tiktok_status_importacao TO authenticated;
GRANT ALL ON public.tiktok_status_importacao TO service_role;
ALTER TABLE public.tiktok_status_importacao ENABLE ROW LEVEL SECURITY;
CREATE POLICY tiktok_status_importacao_leitura ON public.tiktok_status_importacao FOR SELECT TO authenticated USING (true);

CREATE TABLE public.tiktok_status_importacao_linha (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  importacao_id uuid NOT NULL REFERENCES public.tiktok_status_importacao(id) ON DELETE CASCADE,
  order_id text NOT NULL,
  package_id text,
  pedido_id uuid REFERENCES public.pedidos(id),
  status_original text,
  substatus_original text,
  estado_canonico text NOT NULL,
  tipo_cancel_devolucao text,
  skus jsonb NOT NULL DEFAULT '[]'::jsonb,
  valor_pedido numeric,
  valor_reembolsado numeric,
  cancelado_por text,
  cancel_motivo text,
  criado_em_tiktok timestamptz,
  pago_em timestamptz,
  rts_em timestamptz,
  enviado_em timestamptz,
  entregue_em timestamptz,
  cancelado_em timestamptz,
  rastreio text,
  transportadora text,
  status_nf text,
  devolucao_id uuid REFERENCES public.devolucao(id),
  resultado jsonb NOT NULL DEFAULT '{}'::jsonb,
  aplicado_em timestamptz,
  CONSTRAINT tiktok_status_importacao_linha_unico UNIQUE (importacao_id,order_id),
  CONSTRAINT tiktok_status_importacao_linha_skus_array CHECK (jsonb_typeof(skus)='array')
);
GRANT SELECT ON public.tiktok_status_importacao_linha TO authenticated;
GRANT ALL ON public.tiktok_status_importacao_linha TO service_role;
ALTER TABLE public.tiktok_status_importacao_linha ENABLE ROW LEVEL SECURITY;
CREATE POLICY tiktok_status_importacao_linha_leitura ON public.tiktok_status_importacao_linha FOR SELECT TO authenticated USING (true);
CREATE INDEX tiktok_status_importacao_linha_pedido_idx ON public.tiktok_status_importacao_linha (pedido_id,aplicado_em DESC);
CREATE INDEX tiktok_status_importacao_linha_order_idx ON public.tiktok_status_importacao_linha (order_id);

ALTER TABLE public.devolucao ADD COLUMN tiktok_status text;
ALTER TABLE public.devolucao ADD COLUMN tiktok_substatus text;
ALTER TABLE public.devolucao ADD COLUMN tiktok_valor_reembolsado numeric;
ALTER TABLE public.devolucao ADD COLUMN tiktok_status_atualizado_em timestamptz;
COMMENT ON COLUMN public.devolucao.tiktok_status IS 'Status operacional informado pela planilha OrderSKUList; não substitui o status físico/fiscal da devolução.';
COMMENT ON COLUMN public.devolucao.tiktok_valor_reembolsado IS 'Valor reembolsado informado pelo TikTok na importação de status.';

CREATE OR REPLACE FUNCTION public.fn_tiktok_status_normalizar(p_texto text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT translate(lower(regexp_replace(btrim(coalesce(p_texto,'')),'[\s_/-]+',' ','g')),
    'áàâãäéèêëíìîïóòôõöúùûüç',
    'aaaaaeeeeiiiiooooouuuuc');
$$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_status_estado(
  p_status text,p_substatus text,p_tipo text,p_qtd_devolvida numeric,p_valor_reembolsado numeric
) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v_estado text; v_conhecido text;
BEGIN
  IF nullif(btrim(coalesce(p_tipo,'')),'') IS NOT NULL OR coalesce(p_qtd_devolvida,0)>0 OR coalesce(p_valor_reembolsado,0)>0 THEN
    RETURN 'devolucao';
  END IF;
  SELECT d.estado_canonico INTO v_estado FROM public.tiktok_status_dim d
   WHERE d.ativo AND d.campo='substatus' AND d.termo_normalizado=public.fn_tiktok_status_normalizar(p_substatus);
  IF v_estado IS NOT NULL AND v_estado<>'sem_efeito' THEN RETURN v_estado; END IF;
  v_conhecido := v_estado;
  SELECT d.estado_canonico INTO v_estado FROM public.tiktok_status_dim d
   WHERE d.ativo AND d.campo='status' AND d.termo_normalizado=public.fn_tiktok_status_normalizar(p_status);
  IF v_estado IS NOT NULL THEN RETURN v_estado; END IF;
  RETURN coalesce(v_conhecido,'desconhecido');
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_status_alertar(
  p_pedido_id uuid,p_tipo text,p_mensagem text,p_chave text,p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.pedido_eventos e
     WHERE e.pedido_id=p_pedido_id AND e.tipo_evento='alerta_disparado'
       AND e.metadata->>'fonte'='tiktok_planilha' AND e.metadata->>'chave'=p_chave
  ) THEN
    INSERT INTO public.pedido_eventos (pedido_id,tipo_evento,descricao,metadata,automatico,ator_tipo,ator_origem)
    VALUES (p_pedido_id,'alerta_disparado',p_mensagem,
      jsonb_build_object('fonte','tiktok_planilha','tipo',p_tipo,'chave',p_chave)||coalesce(p_metadata,'{}'::jsonb),true,'sistema','tiktok_planilha');
  END IF;
END;
$$;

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
        'erro',l.resultado->>'erro') ORDER BY l.order_id) FROM public.tiktok_status_importacao_linha l WHERE l.importacao_id=v_existente.id),'[]'::jsonb));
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
      ELSIF v_rastreio_novo IS NOT NULL AND v_rastreio.servico IS NULL AND nullif(btrim(coalesce(r->>'transportadora','')),'') IS NOT NULL THEN
        v_mudancas:=array_append(v_mudancas,'Completar a transportadora no rastreio.');
      END IF;

      SELECT c.ordem INTO v_ordem_atual FROM public.pedido_estagio_canal c WHERE c.canal=v_ped.canal AND c.estagio_codigo=v_ped.estagio;
      SELECT c.ordem INTO v_ordem_transporte FROM public.pedido_estagio_canal c WHERE c.canal=v_ped.canal AND c.estagio_codigo='em_transporte';
      v_avancar:=v_estado IN ('em_transito','entregue') AND v_ordem_transporte IS NOT NULL AND coalesce(v_ordem_atual,-1)<v_ordem_transporte AND v_ped.estagio NOT IN ('entregue','cancelado');
      IF v_avancar THEN v_mudancas:=array_append(v_mudancas,format('Avançar estágio %s → em_transporte pela transição oficial.',v_ped.estagio)); END IF;

      IF v_estado='entregue' AND v_ped.estagio<>'entregue' AND v_ped.entregue_em IS NULL THEN
        IF coalesce(v_rastreio_novo,v_rastreio_atual) IS NOT NULL AND NOT (v_rastreio_novo IS NOT NULL AND v_rastreio_atual IS NOT NULL AND v_rastreio_novo<>v_rastreio_atual) THEN
          v_mudancas:=array_append(v_mudancas,'Confirmar entrega pelo rastreio, fonte tiktok_planilha.');
        ELSE
          v_mudancas:=array_append(v_mudancas,'Alerta: entrega sem rastreio compatível; não confirmar automaticamente.');
        END IF;
      ELSIF v_estado='cancelado' AND v_ped.estagio<>'cancelado' THEN
        v_sugerir:=nullif(btrim(coalesce(v_ped.nf_numero,'')),'') IS NULL AND nullif(btrim(coalesce(v_ped.xpm_expedicao_codigo,'')),'') IS NULL AND v_ped.xpm_enviado_em IS NULL;
        v_mudancas:=array_append(v_mudancas,'Alerta “Cancelado no TikTok — conferir NF/XPM”; não cancelar automaticamente.');
        IF v_sugerir THEN v_mudancas:=array_append(v_mudancas,'Sem NF nem XPM: sugerir cancelamento na gaveta.'); END IF;
      ELSIF v_estado='devolucao' THEN
        IF v_dev.id IS NOT NULL THEN
          v_mudancas:=array_append(v_mudancas,format('Atualizar status e valor reembolsado em %s.',v_dev.numero));
        ELSE
          v_mudancas:=array_append(v_mudancas,'Alerta “Devolução aberta no TikTok — declarar devolução”; não criar automaticamente.');
        END IF;
      ELSIF v_estado='desconhecido' THEN
        v_mudancas:=array_append(v_mudancas,'Status sem de-para na dimensão; gravar somente o snapshot.');
      END IF;
    ELSE
      v_sem:=v_sem+1; v_mudancas:=array['Pedido TIK não encontrado pela fila; nenhum efeito.'];
    END IF;

    IF v_encontrado AND coalesce(array_length(v_mudancas,1),0)>0 AND NOT (v_estado IN ('desconhecido','sem_efeito') AND coalesce(array_length(v_mudancas,1),0)=1) THEN v_alterados:=v_alterados+1; END IF;
    v_item:=jsonb_build_object(
      'order_id',v_order,'package_id',nullif(btrim(coalesce(r->>'package_id','')),''),
      'status',r->>'status','substatus',r->>'substatus','estado_canonico',v_estado,
      'tipo_cancel_devolucao',r->>'tipo_cancel_devolucao','skus',CASE WHEN jsonb_typeof(r->'skus')='array' THEN r->'skus' ELSE '[]'::jsonb END,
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

CREATE OR REPLACE FUNCTION public.fn_tiktok_status_aplicar(p_arquivo text,p_pedidos jsonb,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_preview jsonb; v_item jsonb; v_imp uuid; v_linha uuid; v_resultado jsonb;
  v_estado text; v_codigo text; v_atual text; v_dev uuid; v_erros integer:=0; v_aplicados integer:=0;
  v_chave text; v_mensagem text; v_avisos jsonb:='[]'::jsonb; v_status text;
BEGIN
  IF auth.uid() IS NULL OR public.nivel_do_usuario(auth.uid())<4 THEN RAISE EXCEPTION 'Você não tem permissão para importar relatórios do TikTok.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('tiktok_status:'||p_sha));
  v_preview:=public.fn_tiktok_status_preview(p_arquivo,p_pedidos,p_sha);
  IF coalesce((v_preview->>'ja_importado')::boolean,false) THEN RETURN v_preview; END IF;

  INSERT INTO public.tiktok_status_importacao(arquivo_nome,arquivo_sha256,importado_por,linhas_lidas,linhas_novas,linhas_sem_pedido)
  VALUES (p_arquivo,p_sha,auth.uid(),(v_preview->>'total')::integer,(v_preview->>'casados')::integer,(v_preview->>'nao_encontrados')::integer) RETURNING id INTO v_imp;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_preview->'pedidos') LOOP
    v_estado:=v_item->>'estado_canonico'; v_dev:=nullif(v_item->>'devolucao_id','')::uuid;
    INSERT INTO public.tiktok_status_importacao_linha(
      importacao_id,order_id,package_id,pedido_id,status_original,substatus_original,estado_canonico,tipo_cancel_devolucao,skus,
      valor_pedido,valor_reembolsado,cancelado_por,cancel_motivo,criado_em_tiktok,pago_em,rts_em,enviado_em,entregue_em,cancelado_em,
      rastreio,transportadora,status_nf,devolucao_id,resultado)
    VALUES (v_imp,v_item->>'order_id',v_item->>'package_id',nullif(v_item->>'pedido_id','')::uuid,v_item->>'status',v_item->>'substatus',v_estado,
      v_item->>'tipo_cancel_devolucao',v_item->'skus',nullif(v_item->>'valor_pedido','')::numeric,nullif(v_item->>'valor_reembolsado','')::numeric,
      v_item->>'cancelado_por',v_item->>'cancel_motivo',nullif(v_item->>'criado_em','')::timestamptz,nullif(v_item->>'pago_em','')::timestamptz,
      nullif(v_item->>'rts_em','')::timestamptz,nullif(v_item->>'enviado_em','')::timestamptz,nullif(v_item->>'entregue_em','')::timestamptz,
      nullif(v_item->>'cancelado_em','')::timestamptz,v_item->>'rastreio',v_item->>'transportadora',v_item->>'status_nf',v_dev,
      jsonb_build_object('mudancas',v_item->'mudancas','sugerir_cancelamento',coalesce((v_item->>'sugerir_cancelamento')::boolean,false)))
    RETURNING id INTO v_linha;

    IF coalesce((v_item->>'encontrado')::boolean,false) THEN
      BEGIN
        v_atual:=v_item->>'rastreio_atual';
        IF nullif(v_item->>'rastreio','') IS NOT NULL AND v_atual IS NOT NULL AND v_item->>'rastreio'<>v_atual THEN
          v_chave:='rastreio:'||md5(v_atual||'>'||(v_item->>'rastreio'));
          PERFORM public.fn_tiktok_status_alertar((v_item->>'pedido_id')::uuid,'rastreio_divergente',
            format('Rastreio divergente no TikTok — SNCF %s · TikTok %s; nada foi sobrescrito.',v_atual,v_item->>'rastreio'),v_chave,
            jsonb_build_object('rastreio_sncf',v_atual,'rastreio_tiktok',v_item->>'rastreio','importacao_id',v_imp));
        END IF;

        IF v_estado='cancelado' AND v_item->>'estagio_atual'<>'cancelado' THEN
          v_mensagem:='Cancelado no TikTok — conferir NF/XPM'
            ||coalesce(' · motivo: '||nullif(v_item->>'cancel_motivo',''),'')
            ||coalesce(' · cancelado por: '||nullif(v_item->>'cancelado_por',''),'')
            ||CASE WHEN coalesce((v_item->>'sugerir_cancelamento')::boolean,false) THEN ' · sem NF nem XPM: cancelamento sugerido na gaveta.' ELSE '' END;
          v_chave:='cancelado:'||md5(coalesce(v_item->>'cancelado_em','')||coalesce(v_item->>'cancel_motivo','')||coalesce(v_item->>'cancelado_por',''));
          PERFORM public.fn_tiktok_status_alertar((v_item->>'pedido_id')::uuid,'cancelado_tiktok',v_mensagem,v_chave,
            jsonb_build_object('cancel_motivo',v_item->>'cancel_motivo','cancelado_por',v_item->>'cancelado_por','cancelado_em',v_item->>'cancelado_em',
              'sugerir_cancelamento',coalesce((v_item->>'sugerir_cancelamento')::boolean,false),'importacao_id',v_imp));
        END IF;

        IF v_estado='devolucao' THEN
          IF v_dev IS NOT NULL THEN
            UPDATE public.devolucao SET tiktok_status=v_item->>'status',tiktok_substatus=v_item->>'substatus',
              tiktok_valor_reembolsado=nullif(v_item->>'valor_reembolsado','')::numeric,tiktok_status_atualizado_em=now()
             WHERE id=v_dev;
          ELSE
            v_chave:='devolucao:'||md5(coalesce(v_item->>'tipo_cancel_devolucao','')||coalesce(v_item->>'valor_reembolsado','')||coalesce(v_item->>'substatus',''));
            PERFORM public.fn_tiktok_status_alertar((v_item->>'pedido_id')::uuid,'devolucao_tiktok',
              'Devolução aberta no TikTok — declarar devolução.',v_chave,
              jsonb_build_object('tipo_cancel_devolucao',v_item->>'tipo_cancel_devolucao','valor_reembolsado',v_item->>'valor_reembolsado','importacao_id',v_imp));
          END IF;
        END IF;

        v_codigo:=coalesce(nullif(v_item->>'rastreio',''),v_atual);
        IF v_estado IN ('em_transito','entregue') AND coalesce((v_item->>'avancar_transporte')::boolean,false) THEN
          PERFORM public.fn_transicionar_pedido((v_item->>'pedido_id')::uuid,'em_transporte','tiktok_planilha_envio',
            'Enviado no TikTok — estágio avançado pela planilha importada',
            jsonb_build_object('fonte','tiktok_planilha','importacao_id',v_imp,'order_id',v_item->>'order_id'),NULL);
        END IF;

        IF v_estado IN ('em_transito','entregue') AND v_codigo IS NOT NULL
           AND NOT (nullif(v_item->>'rastreio','') IS NOT NULL AND v_atual IS NOT NULL AND v_item->>'rastreio'<>v_atual) THEN
          INSERT INTO public.pedido_rastreamento(codigo_rastreio,pedido_id,servico,status_atual,data_ultima_atualizacao,entregue_fonte,entregue_confirmado_em)
          VALUES (v_codigo,(v_item->>'pedido_id')::uuid,nullif(v_item->>'transportadora',''),coalesce(v_item->>'substatus',v_item->>'status'),
            coalesce(nullif(v_item->>'enviado_em','')::timestamptz,nullif(v_item->>'entregue_em','')::timestamptz,now()),
            CASE WHEN v_estado='entregue' THEN 'tiktok_planilha' END,
            CASE WHEN v_estado='entregue' THEN coalesce(nullif(v_item->>'entregue_em','')::timestamptz,now()) END)
          ON CONFLICT (codigo_rastreio) DO UPDATE SET
            servico=coalesce(pedido_rastreamento.servico,excluded.servico),
            status_atual=excluded.status_atual,
            data_ultima_atualizacao=coalesce(pedido_rastreamento.data_ultima_atualizacao,excluded.data_ultima_atualizacao),
            entregue_fonte=coalesce(pedido_rastreamento.entregue_fonte,excluded.entregue_fonte),
            entregue_confirmado_em=coalesce(pedido_rastreamento.entregue_confirmado_em,excluded.entregue_confirmado_em);
        ELSIF v_estado='entregue' AND v_item->>'estagio_atual'<>'entregue' THEN
          PERFORM public.fn_tiktok_status_alertar((v_item->>'pedido_id')::uuid,'entrega_sem_rastreio',
            'Entregue no TikTok, mas sem rastreio compatível para confirmar pela porta oficial — revisar.',
            'entrega_sem_rastreio:'||md5(coalesce(v_item->>'entregue_em','')||coalesce(v_atual,'')),jsonb_build_object('importacao_id',v_imp));
        END IF;

        v_resultado:=jsonb_build_object('ok',true,'aplicado',true,'mudancas',v_item->'mudancas',
          'sugerir_cancelamento',coalesce((v_item->>'sugerir_cancelamento')::boolean,false));
        UPDATE public.tiktok_status_importacao_linha SET resultado=v_resultado,aplicado_em=now() WHERE id=v_linha;
        v_aplicados:=v_aplicados+1;
      EXCEPTION WHEN OTHERS THEN
        v_erros:=v_erros+1;
        UPDATE public.tiktok_status_importacao_linha SET resultado=resultado||jsonb_build_object('ok',false,'erro',SQLERRM) WHERE id=v_linha;
        v_avisos:=v_avisos||jsonb_build_array(jsonb_build_object('order_id',v_item->>'order_id','erro',SQLERRM));
      END;
    END IF;
  END LOOP;

  UPDATE public.tiktok_status_importacao SET linhas_atualizadas=v_aplicados,
    status=CASE WHEN v_erros>0 OR (v_preview->>'nao_encontrados')::integer>0 THEN 'parcial' ELSE 'processado' END,avisos=v_avisos
   WHERE id=v_imp RETURNING status INTO v_status;
  RETURN jsonb_build_object('ok',true,'ja_importado',false,'importacao_id',v_imp,'total',v_preview->>'total',
    'casados',v_preview->>'casados','nao_encontrados',v_preview->>'nao_encontrados','aplicados',v_aplicados,'erros',v_erros,
    'status',v_status,'avisos',v_avisos);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_derivar_entregue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_estado text; v_correios_entregue boolean; v_shopify_entregue boolean; v_marketplace_entregue boolean; v_tiktok_entregue boolean;
BEGIN
  v_estado:=public.fn_rastreio_estado_canonico(NEW.eventos,NEW.status_atual);
  v_correios_entregue:=(coalesce(v_estado,'nao_classificado')='entregue');
  v_shopify_entregue:=(NEW.entregue_fonte='shopify' AND NEW.entregue_confirmado_em IS NOT NULL);
  v_marketplace_entregue:=(NEW.entregue_fonte='marketplace' AND NEW.entregue_confirmado_em IS NOT NULL);
  v_tiktok_entregue:=(NEW.entregue_fonte='tiktok_planilha' AND NEW.entregue_confirmado_em IS NOT NULL);
  IF v_correios_entregue THEN
    IF NEW.entregue_fonte IS NULL THEN NEW.entregue_fonte:='correios'; NEW.entregue_confirmado_em:=coalesce(NEW.data_ultima_atualizacao,now()); END IF;
    NEW.estado_canonico:='entregue'; NEW.entregue:=true;
  ELSIF v_shopify_entregue OR v_marketplace_entregue OR v_tiktok_entregue THEN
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
  v_rotulo:=CASE v_fonte WHEN 'shopify' THEN 'Shopify (fulfillment)' WHEN 'marketplace' THEN 'rastreio do marketplace (Bling)'
    WHEN 'tiktok_planilha' THEN 'planilha de pedidos do TikTok' ELSE 'rastreio dos Correios' END;
  v_quando:=coalesce(NEW.entregue_confirmado_em,NEW.data_ultima_atualizacao,now());
  SELECT estagio INTO v_estagio FROM public.pedidos WHERE id=NEW.pedido_id;
  IF v_estagio IS NULL THEN RETURN NEW; END IF;
  IF v_estagio NOT IN ('faturado','em_transporte') THEN
    INSERT INTO public.pedido_eventos(pedido_id,tipo_evento,descricao,metadata,automatico)
    VALUES(NEW.pedido_id,'alerta_disparado','Entrega confirmada por '||v_rotulo||' mas pedido esta em estagio incompativel - avanco nao aplicado.',
      jsonb_build_object('origem','pedido_rastreamento','tipo','entrega_em_estagio_incompativel','codigo_rastreio',NEW.codigo_rastreio,
        'entregue_fonte',v_fonte,'estagio_no_momento',v_estagio),true);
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

CREATE OR REPLACE VIEW public.vw_tiktok_status_pedido WITH (security_invoker=true) AS
SELECT DISTINCT ON (l.pedido_id)
  l.pedido_id,l.order_id,l.package_id,l.status_original,l.substatus_original,l.estado_canonico,l.tipo_cancel_devolucao,
  l.skus,l.valor_pedido,l.valor_reembolsado,l.cancelado_por,l.cancel_motivo,l.criado_em_tiktok,l.pago_em,l.rts_em,
  l.enviado_em,l.entregue_em,l.cancelado_em,l.rastreio,l.transportadora,l.status_nf,l.devolucao_id,l.resultado,
  i.id AS importacao_id,i.arquivo_nome,i.importado_em
FROM public.tiktok_status_importacao_linha l
JOIN public.tiktok_status_importacao i ON i.id=l.importacao_id
WHERE l.pedido_id IS NOT NULL
ORDER BY l.pedido_id,i.importado_em DESC,l.id DESC;
GRANT SELECT ON public.vw_tiktok_status_pedido TO authenticated;
GRANT SELECT ON public.vw_tiktok_status_pedido TO service_role;

REVOKE ALL ON FUNCTION public.fn_tiktok_status_alertar(uuid,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_tiktok_status_alertar(uuid,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.fn_tiktok_status_preview(text,jsonb,text),public.fn_tiktok_status_aplicar(text,jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_tiktok_status_preview(text,jsonb,text),public.fn_tiktok_status_aplicar(text,jsonb,text) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_tiktok_status_normalizar(text),public.fn_tiktok_status_estado(text,text,text,numeric,numeric) TO authenticated,service_role;

COMMENT ON TABLE public.tiktok_status_importacao IS 'TIKTOK-IMPORTA-STATUS: lote idempotente da aba OrderSKUList; prévia antes da aplicação e hash único por arquivo.';
COMMENT ON TABLE public.tiktok_status_importacao_linha IS 'Snapshot operacional agregado por Order ID. Não contém CPF, nome/telefone do destinatário, endereço, usuário do comprador, instruções de envio ou mensagem do comprador.';
COMMENT ON TABLE public.tiktok_status_dim IS 'De-para editável de status/substatus do Seller Center para o estado canônico; a importação não possui lista fixa de status no código.';
