-- TIK-MIGRACAO: registra o que a frente TIK-DEVOLUCAO criou direto no banco em 06/12/2026.
-- Gerado do estado vivo (pg_get_functiondef/viewdef/constraintdef). Idempotente: não altera nada no banco atual.
-- RLS, policies e constraint só são tocadas quando faltam, para não pedir trava exclusiva à toa.
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.tiktok_importacao (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "marketplace_codigo" text DEFAULT 'TIK'::text NOT NULL,
  "tipo" text NOT NULL,
  "arquivo_nome" text NOT NULL,
  "arquivo_sha256" text,
  "arquivo_storage_path" text,
  "gerado_em" timestamp with time zone,
  "linhas_lidas" integer DEFAULT 0,
  "linhas_novas" integer DEFAULT 0,
  "linhas_atualizadas" integer DEFAULT 0,
  "linhas_sem_pedido" integer DEFAULT 0,
  "avisos" jsonb DEFAULT '[]'::jsonb,
  "status" text DEFAULT 'processado'::text NOT NULL,
  "erro_detalhe" text,
  "importado_por" uuid,
  "importado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tiktok_importacao_pkey" PRIMARY KEY (id),
  CONSTRAINT "tiktok_importacao_status_check" CHECK ((status = ANY (ARRAY['processado'::text, 'erro'::text, 'parcial'::text]))),
  CONSTRAINT "tiktok_importacao_tipo_check" CHECK ((tipo = ANY (ARRAY['pedidos'::text, 'devolucoes'::text, 'financeiro_em_espera'::text, 'financeiro_demonstrativo'::text, 'financeiro_pagamentos'::text]))),
  CONSTRAINT "tiktok_importacao_marketplace_codigo_fkey" FOREIGN KEY (marketplace_codigo) REFERENCES marketplace_loja(codigo)
);
DO $do$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.tiktok_importacao'::regclass) THEN
    ALTER TABLE public.tiktok_importacao ENABLE ROW LEVEL SECURITY;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tiktok_importacao' AND policyname='tiktok_importacao_auth') THEN
    CREATE POLICY "tiktok_importacao_auth" ON public.tiktok_importacao AS PERMISSIVE FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $do$;
COMMENT ON TABLE public.tiktok_importacao IS 'TIK-F0 06/12/2026: um registro por arquivo do Seller Center subido no SNCF (pedidos, devoluções, financeiro). Mesmo padrão das importações de extrato bancário.';

CREATE TABLE IF NOT EXISTS public.tiktok_pedido (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tiktok_order_id" text NOT NULL,
  "tiktok_sku_id" text NOT NULL,
  "package_id" text,
  "pedido_id" uuid,
  "seller_sku" text,
  "produto_nome" text,
  "variacao" text,
  "categoria" text,
  "quantidade" numeric,
  "qtd_devolvida" numeric,
  "status_pedido" text,
  "substatus_pedido" text,
  "tipo_cancel_devolucao" text,
  "valor_pedido" numeric,
  "valor_reembolsado" numeric,
  "frete_cobrado" numeric,
  "frete_original" numeric,
  "desconto_plataforma" numeric,
  "desconto_vendedor" numeric,
  "forma_pagamento" text,
  "cancelado_por" text,
  "cancel_motivo" text,
  "criado_em_tiktok" timestamp with time zone,
  "pago_em" timestamp with time zone,
  "enviado_em" timestamp with time zone,
  "entregue_em" timestamp with time zone,
  "cancelado_em" timestamp with time zone,
  "armazem" text,
  "rastreio" text,
  "transportadora" text,
  "opcao_entrega" text,
  "peso_kg" numeric,
  "comprador_username" text,
  "status_nf" text,
  "bruto" jsonb NOT NULL,
  "importacao_id" uuid NOT NULL,
  "primeira_vez_em" timestamp with time zone DEFAULT now() NOT NULL,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tiktok_pedido_pkey" PRIMARY KEY (id),
  CONSTRAINT "tiktok_pedido_tiktok_order_id_tiktok_sku_id_key" UNIQUE (tiktok_order_id, tiktok_sku_id),
  CONSTRAINT "tiktok_pedido_importacao_id_fkey" FOREIGN KEY (importacao_id) REFERENCES tiktok_importacao(id),
  CONSTRAINT "tiktok_pedido_pedido_id_fkey" FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
);
CREATE INDEX IF NOT EXISTS tiktok_pedido_pedido_id_idx ON public.tiktok_pedido USING btree (pedido_id);
DO $do$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.tiktok_pedido'::regclass) THEN
    ALTER TABLE public.tiktok_pedido ENABLE ROW LEVEL SECURITY;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tiktok_pedido' AND policyname='tiktok_pedido_auth') THEN
    CREATE POLICY "tiktok_pedido_auth" ON public.tiktok_pedido AS PERMISSIVE FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $do$;
COMMENT ON TABLE public.tiktok_pedido IS 'TIK-F0: espelho do export "Todos os pedidos" do TikTok Seller Center. Última versão por pedido×SKU; linha inteira em bruto para BI. pedido_id casa com bling_pedido_fila_mkt.numero_loja.';

CREATE TABLE IF NOT EXISTS public.tiktok_devolucao (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tiktok_return_id" text NOT NULL,
  "tiktok_order_id" text NOT NULL,
  "tiktok_sku_id" text,
  "pedido_id" uuid,
  "devolucao_id" uuid,
  "seller_sku" text,
  "produto_nome" text,
  "variacao" text,
  "comprador_username" text,
  "tipo_devolucao" text,
  "motivo" text,
  "nota_comprador" text,
  "solicitado_em" timestamp with time zone,
  "valor_unitario" numeric,
  "quantidade" numeric,
  "rastreio_reverso" text,
  "status_devolucao" text,
  "substatus_devolucao" text,
  "reembolsado_em" timestamp with time zone,
  "status_disputa" text,
  "status_recurso" text,
  "status_indenizacao" text,
  "valor_indenizacao" numeric,
  "bruto" jsonb NOT NULL,
  "importacao_id" uuid NOT NULL,
  "primeira_vez_em" timestamp with time zone DEFAULT now() NOT NULL,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tiktok_devolucao_pkey" PRIMARY KEY (id),
  CONSTRAINT "tiktok_devolucao_tiktok_return_id_key" UNIQUE (tiktok_return_id),
  CONSTRAINT "tiktok_devolucao_devolucao_id_fkey" FOREIGN KEY (devolucao_id) REFERENCES devolucao(id),
  CONSTRAINT "tiktok_devolucao_importacao_id_fkey" FOREIGN KEY (importacao_id) REFERENCES tiktok_importacao(id),
  CONSTRAINT "tiktok_devolucao_pedido_id_fkey" FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
);
CREATE INDEX IF NOT EXISTS tiktok_devolucao_pedido_id_idx ON public.tiktok_devolucao USING btree (pedido_id);
CREATE INDEX IF NOT EXISTS tiktok_devolucao_devolucao_id_idx ON public.tiktok_devolucao USING btree (devolucao_id);
DO $do$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.tiktok_devolucao'::regclass) THEN
    ALTER TABLE public.tiktok_devolucao ENABLE ROW LEVEL SECURITY;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tiktok_devolucao' AND policyname='tiktok_devolucao_auth') THEN
    CREATE POLICY "tiktok_devolucao_auth" ON public.tiktok_devolucao AS PERMISSIVE FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $do$;
COMMENT ON TABLE public.tiktok_devolucao IS 'TIK-F0: espelho do export "Pedidos de devolução/reembolso". Uma linha por Return Order ID; devolucao_id aponta a DEV-MKT aberta a partir dela. Fatos para a esteira: reembolsado_em, rastreio_reverso, status_disputa/recurso/indenizacao.';

CREATE TABLE IF NOT EXISTS public.tiktok_financeiro (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tiktok_order_id" text NOT NULL,
  "tipo_transacao" text NOT NULL,
  "fase" text NOT NULL,
  "pedido_id" uuid,
  "tiktok_sku_id" text,
  "quantidade" numeric,
  "transacao_criada_em" timestamp with time zone,
  "valor_liquidacao" numeric,
  "liquidacao_estimada_em" date,
  "liquidado_em" date,
  "pago_em" date,
  "motivo_nao_liquidacao" text,
  "venda_liquida" numeric,
  "subtotal_antes_desconto" numeric,
  "desconto_vendedor" numeric,
  "reembolso_produto" numeric,
  "frete_liquido" numeric,
  "frete_custo" numeric,
  "frete_cliente" numeric,
  "frete_coberto_tiktok" numeric,
  "frete_devolucao" numeric,
  "taxas_impostos" numeric,
  "comissao_plataforma" numeric,
  "taxa_servico" numeric,
  "taxa_sfp" numeric,
  "impostos" numeric,
  "icms_difal" numeric,
  "comissao_afiliados" numeric,
  "valor_ajuste" numeric,
  "motivo_ajuste" text,
  "pagamento_cliente" numeric,
  "reembolso_cliente" numeric,
  "demonstrativo_id" text DEFAULT ''::text NOT NULL,
  "pagamento_id" text,
  "bruto" jsonb NOT NULL,
  "importacao_id" uuid NOT NULL,
  "primeira_vez_em" timestamp with time zone DEFAULT now() NOT NULL,
  "atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tiktok_financeiro_fase_check" CHECK ((fase = ANY (ARRAY['em_espera'::text, 'liquidado'::text, 'pago'::text]))),
  CONSTRAINT "tiktok_financeiro_pkey" PRIMARY KEY (id),
  CONSTRAINT "tiktok_financeiro_tiktok_order_id_tipo_transacao_fase_demon_key" UNIQUE (tiktok_order_id, tipo_transacao, fase, demonstrativo_id),
  CONSTRAINT "tiktok_financeiro_importacao_id_fkey" FOREIGN KEY (importacao_id) REFERENCES tiktok_importacao(id),
  CONSTRAINT "tiktok_financeiro_pedido_id_fkey" FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
);
CREATE INDEX IF NOT EXISTS tiktok_financeiro_pedido_id_idx ON public.tiktok_financeiro USING btree (pedido_id);
DO $do$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.tiktok_financeiro'::regclass) THEN
    ALTER TABLE public.tiktok_financeiro ENABLE ROW LEVEL SECURITY;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='tiktok_financeiro' AND policyname='tiktok_financeiro_auth') THEN
    CREATE POLICY "tiktok_financeiro_auth" ON public.tiktok_financeiro AS PERMISSIVE FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $do$;
COMMENT ON TABLE public.tiktok_financeiro IS 'TIK-F0: espelho do financeiro do TikTok por pedido/ajuste. fase em_espera (export "Em espera"), liquidado (Demonstrativos) e pago (Pagamentos) — as duas últimas entram quando o primeiro arquivo chegar. Passo conferir_repasse lê daqui.';

GRANT ALL ON public.tiktok_importacao TO authenticated;
GRANT ALL ON public.tiktok_importacao TO service_role;
GRANT ALL ON public.tiktok_pedido TO authenticated;
GRANT ALL ON public.tiktok_pedido TO service_role;
GRANT ALL ON public.tiktok_devolucao TO authenticated;
GRANT ALL ON public.tiktok_devolucao TO service_role;
GRANT ALL ON public.tiktok_financeiro TO authenticated;
GRANT ALL ON public.tiktok_financeiro TO service_role;

CREATE OR REPLACE FUNCTION public.fn_tiktok_num(p text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case when p is null or btrim(p) in ('','/','-') then null
    else nullif(regexp_replace(replace(regexp_replace(p,'[^0-9,.\-]','','g'), ',', '.'), '\.(?=.*\.)', '', 'g'),'')::numeric end $function$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_ts(p text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE s text := nullif(btrim(coalesce(p,'')),''); BEGIN
  IF s IS NULL OR s IN ('/','-') THEN RETURN NULL; END IF;
  IF s ~ '^\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2}$' THEN RETURN to_timestamp(s,'DD/MM/YYYY HH24:MI:SS') AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'; END IF; -- devoluções: dd/mm/yyyy
  IF s ~ '^\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}:\d{2} [AP]M$' THEN RETURN to_timestamp(s,'MM/DD/YYYY HH12:MI:SS AM') AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'; END IF; -- pedidos: mm/dd/yyyy AM/PM
  IF s ~ '^\d{4}/\d{2}/\d{2}( \d{2}:\d{2}:\d{2})?$' THEN RETURN to_timestamp(s,'YYYY/MM/DD HH24:MI:SS') AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'; END IF; -- financeiro: yyyy/mm/dd
  RETURN s::timestamptz;
EXCEPTION WHEN OTHERS THEN RETURN NULL; END $function$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_pedido_id(p_order text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
AS $function$
  select f.pedido_id from bling_pedido_fila_mkt f where f.marketplace_codigo='TIK' and f.numero_loja=btrim(p_order) limit 1 $function$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_importar_pedidos(p_arquivo text, p_linhas jsonb, p_sha text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_imp uuid; v_lidas int:=0; v_novas int:=0; v_atu int:=0; v_sem int:=0; r jsonb; v_pid uuid; v_ex boolean;
BEGIN
  IF p_sha IS NOT NULL AND EXISTS (SELECT 1 FROM tiktok_importacao WHERE arquivo_sha256=p_sha) THEN RAISE EXCEPTION 'Este arquivo já foi importado.'; END IF;
  INSERT INTO tiktok_importacao(tipo,arquivo_nome,arquivo_sha256,importado_por) VALUES ('pedidos',p_arquivo,p_sha,auth.uid()) RETURNING id INTO v_imp;
  FOR r IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    CONTINUE WHEN coalesce(r->>'Order ID','') !~ '^\d{10,}$'; -- pula linha de legenda
    v_lidas := v_lidas+1; v_pid := fn_tiktok_pedido_id(r->>'Order ID'); IF v_pid IS NULL THEN v_sem := v_sem+1; END IF;
    SELECT EXISTS(SELECT 1 FROM tiktok_pedido WHERE tiktok_order_id=r->>'Order ID' AND tiktok_sku_id=coalesce(r->>'SKU ID','')) INTO v_ex;
    INSERT INTO tiktok_pedido (tiktok_order_id,tiktok_sku_id,package_id,pedido_id,seller_sku,produto_nome,variacao,categoria,quantidade,qtd_devolvida,
      status_pedido,substatus_pedido,tipo_cancel_devolucao,valor_pedido,valor_reembolsado,frete_cobrado,frete_original,desconto_plataforma,desconto_vendedor,
      forma_pagamento,cancelado_por,cancel_motivo,criado_em_tiktok,pago_em,enviado_em,entregue_em,cancelado_em,armazem,rastreio,transportadora,opcao_entrega,peso_kg,comprador_username,status_nf,bruto,importacao_id)
    VALUES (r->>'Order ID',coalesce(r->>'SKU ID',''),r->>'Package ID',v_pid,r->>'Seller SKU',r->>'Product Name',r->>'Variation',r->>'Product Category',
      fn_tiktok_num(r->>'Quantity'),fn_tiktok_num(r->>'Sku Quantity of return'),r->>'Order Status',r->>'Order Substatus',r->>'Cancelation/Return Type',
      fn_tiktok_num(r->>'Order Amount'),fn_tiktok_num(r->>'Order Refund Amount'),fn_tiktok_num(r->>'Shipping Fee After Discount'),fn_tiktok_num(r->>'Original Shipping Fee'),
      fn_tiktok_num(r->>'SKU Platform Discount'),fn_tiktok_num(r->>'SKU Seller Discount'),r->>'Payment Method',r->>'Cancel By',r->>'Cancel Reason',
      fn_tiktok_ts(r->>'Created Time'),fn_tiktok_ts(r->>'Paid Time'),fn_tiktok_ts(r->>'Shipped Time'),fn_tiktok_ts(r->>'Delivered Time'),fn_tiktok_ts(r->>'Cancelled Time'),
      r->>'Warehouse Name',r->>'Tracking ID',r->>'Shipping Provider Name',r->>'Delivery Option',fn_tiktok_num(r->>'Weight(kg)'),r->>'Buyer Username',r->>'Invoice Status',r,v_imp)
    ON CONFLICT (tiktok_order_id,tiktok_sku_id) DO UPDATE SET package_id=excluded.package_id,pedido_id=coalesce(excluded.pedido_id,tiktok_pedido.pedido_id),quantidade=excluded.quantidade,qtd_devolvida=excluded.qtd_devolvida,
      status_pedido=excluded.status_pedido,substatus_pedido=excluded.substatus_pedido,tipo_cancel_devolucao=excluded.tipo_cancel_devolucao,valor_pedido=excluded.valor_pedido,valor_reembolsado=excluded.valor_reembolsado,
      frete_cobrado=excluded.frete_cobrado,frete_original=excluded.frete_original,desconto_plataforma=excluded.desconto_plataforma,desconto_vendedor=excluded.desconto_vendedor,cancelado_por=excluded.cancelado_por,cancel_motivo=excluded.cancel_motivo,
      pago_em=excluded.pago_em,enviado_em=excluded.enviado_em,entregue_em=excluded.entregue_em,cancelado_em=excluded.cancelado_em,rastreio=excluded.rastreio,transportadora=excluded.transportadora,status_nf=excluded.status_nf,bruto=excluded.bruto,importacao_id=v_imp,atualizado_em=now();
    IF v_ex THEN v_atu := v_atu+1; ELSE v_novas := v_novas+1; END IF;
  END LOOP;
  -- status do pedido SNCF: entregue (só se ainda não marcado)
  UPDATE pedidos p SET entregue_em = t.entregue_em FROM tiktok_pedido t WHERE t.pedido_id=p.id AND t.importacao_id=v_imp AND t.entregue_em IS NOT NULL AND p.entregue_em IS NULL;
  UPDATE tiktok_importacao SET linhas_lidas=v_lidas,linhas_novas=v_novas,linhas_atualizadas=v_atu,linhas_sem_pedido=v_sem,
    status=CASE WHEN v_sem>0 THEN 'parcial' ELSE 'processado' END,
    avisos=CASE WHEN v_sem>0 THEN jsonb_build_array(v_sem||' pedido(s) do TikTok sem par no SNCF (ainda não desceram pelo Bling)') ELSE '[]'::jsonb END WHERE id=v_imp;
  RETURN jsonb_build_object('ok',true,'importacao_id',v_imp,'lidas',v_lidas,'novas',v_novas,'atualizadas',v_atu,'sem_pedido',v_sem);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_importar_devolucoes(p_arquivo text, p_linhas jsonb, p_sha text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_imp uuid; v_lidas int:=0; v_novas int:=0; v_atu int:=0; v_sem int:=0; v_abertas int:=0; r jsonb; v_pid uuid; v_ex boolean; v_dev uuid; v_res jsonb; v_avisos jsonb:='[]'; v_status_conhecidos text[] := array['to process','return shipped','returned','refunded','completed','cancelled','closed','pending','processing','approved','rejected'];
BEGIN
  IF p_sha IS NOT NULL AND EXISTS (SELECT 1 FROM tiktok_importacao WHERE arquivo_sha256=p_sha) THEN RAISE EXCEPTION 'Este arquivo já foi importado.'; END IF;
  INSERT INTO tiktok_importacao(tipo,arquivo_nome,arquivo_sha256,importado_por) VALUES ('devolucoes',p_arquivo,p_sha,auth.uid()) RETURNING id INTO v_imp;
  FOR r IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    CONTINUE WHEN coalesce(r->>'Return Order ID','') !~ '^\d{10,}$';
    v_lidas := v_lidas+1; v_pid := fn_tiktok_pedido_id(r->>'Order ID'); IF v_pid IS NULL THEN v_sem := v_sem+1; END IF;
    SELECT EXISTS(SELECT 1 FROM tiktok_devolucao WHERE tiktok_return_id=r->>'Return Order ID') INTO v_ex;
    INSERT INTO tiktok_devolucao (tiktok_return_id,tiktok_order_id,tiktok_sku_id,pedido_id,seller_sku,produto_nome,variacao,comprador_username,tipo_devolucao,motivo,nota_comprador,solicitado_em,
      valor_unitario,quantidade,rastreio_reverso,status_devolucao,substatus_devolucao,reembolsado_em,status_disputa,status_recurso,status_indenizacao,valor_indenizacao,bruto,importacao_id)
    VALUES (r->>'Return Order ID',r->>'Order ID',r->>'SKU ID',v_pid,r->>'Seller SKU',r->>'Product Name',r->>'SKU Name',r->>'Buyer Username',r->>'Return Type',r->>'Return Reason',r->>'Buyer Note',fn_tiktok_ts(r->>'Time Requested'),
      fn_tiktok_num(r->>'Return unit price'),fn_tiktok_num(r->>'Return Quantity'),nullif(btrim(r->>'Return Logistics Tracking ID'),''),r->>'Return Status',r->>'Return Sub Status',fn_tiktok_ts(r->>'Refund Time'),
      nullif(r->>'Dispute Status',''),nullif(r->>'Appeal Status',''),nullif(r->>'Compensation Status',''),fn_tiktok_num(r->>'Compensation Amount'),r,v_imp)
    ON CONFLICT (tiktok_return_id) DO UPDATE SET pedido_id=coalesce(excluded.pedido_id,tiktok_devolucao.pedido_id),rastreio_reverso=coalesce(excluded.rastreio_reverso,tiktok_devolucao.rastreio_reverso),
      status_devolucao=excluded.status_devolucao,substatus_devolucao=excluded.substatus_devolucao,reembolsado_em=coalesce(excluded.reembolsado_em,tiktok_devolucao.reembolsado_em),
      status_disputa=excluded.status_disputa,status_recurso=excluded.status_recurso,status_indenizacao=excluded.status_indenizacao,valor_indenizacao=excluded.valor_indenizacao,bruto=excluded.bruto,importacao_id=v_imp,atualizado_em=now();
    IF v_ex THEN v_atu := v_atu+1; ELSE v_novas := v_novas+1; END IF;
    IF lower(coalesce(r->>'Return Status','')) <> ALL(v_status_conhecidos) THEN v_avisos := v_avisos || jsonb_build_object('tipo','status_novo','return_id',r->>'Return Order ID','status',r->>'Return Status'); END IF;
    -- nascimento da DEV-MKT (só devolução com retorno físico e pedido casado, sem devolução viva)
    IF v_pid IS NOT NULL AND lower(coalesce(r->>'Return Type','')) LIKE 'return%' AND NOT EXISTS (SELECT 1 FROM devolucao d WHERE d.pedido_id=v_pid AND d.status<>'cancelada') THEN
      BEGIN
        v_res := registrar_devolucao_marketplace(v_pid, 'TikTok · '||coalesce(r->>'Return Reason','devolução pedida na plataforma')||' (devolução '||(r->>'Return Order ID')||')', NULL, 'reembolso', fn_tiktok_num(r->>'Return unit price')*coalesce(fn_tiktok_num(r->>'Return Quantity'),1), NULL,
          jsonb_build_array(jsonb_build_object('sku',r->>'Seller SKU','descricao',r->>'Product Name','quantidade',coalesce(fn_tiktok_num(r->>'Return Quantity'),1),'valor_unitario',fn_tiktok_num(r->>'Return unit price'))));
        v_abertas := v_abertas+1;
      EXCEPTION WHEN OTHERS THEN v_avisos := v_avisos || jsonb_build_object('tipo','erro_abertura','return_id',r->>'Return Order ID','erro',SQLERRM); END;
    END IF;
    -- espelha rastreio reverso e reembolso na devolução viva
    UPDATE devolucao d SET rastreio_reverso = coalesce(d.rastreio_reverso, t.rastreio_reverso), reversa_origem = coalesce(d.reversa_origem,'plataforma')
      FROM tiktok_devolucao t WHERE t.tiktok_return_id=r->>'Return Order ID' AND d.id=t.devolucao_id AND t.rastreio_reverso IS NOT NULL AND d.rastreio_reverso IS NULL;
  END LOOP;
  UPDATE tiktok_importacao SET linhas_lidas=v_lidas,linhas_novas=v_novas,linhas_atualizadas=v_atu,linhas_sem_pedido=v_sem,avisos=v_avisos,
    status=CASE WHEN v_sem>0 OR jsonb_array_length(v_avisos)>0 THEN 'parcial' ELSE 'processado' END WHERE id=v_imp;
  RETURN jsonb_build_object('ok',true,'importacao_id',v_imp,'lidas',v_lidas,'novas',v_novas,'atualizadas',v_atu,'sem_pedido',v_sem,'devolucoes_abertas',v_abertas,'avisos',v_avisos);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_tiktok_importar_financeiro(p_arquivo text, p_fase text, p_linhas jsonb, p_sha text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_imp uuid; v_lidas int:=0; v_novas int:=0; v_atu int:=0; v_sem int:=0; r jsonb; v_pid uuid; v_ex boolean; v_ord text;
BEGIN
  IF p_fase NOT IN ('em_espera','liquidado','pago') THEN RAISE EXCEPTION 'Fase inválida: %', p_fase; END IF;
  IF p_sha IS NOT NULL AND EXISTS (SELECT 1 FROM tiktok_importacao WHERE arquivo_sha256=p_sha) THEN RAISE EXCEPTION 'Este arquivo já foi importado.'; END IF;
  INSERT INTO tiktok_importacao(tipo,arquivo_nome,arquivo_sha256,importado_por) VALUES (CASE p_fase WHEN 'em_espera' THEN 'financeiro_em_espera' WHEN 'liquidado' THEN 'financeiro_demonstrativo' ELSE 'financeiro_pagamentos' END,p_arquivo,p_sha,auth.uid()) RETURNING id INTO v_imp;
  FOR r IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    v_ord := coalesce(r->>'ID do pedido/ajuste', r->>'Order/adjustment ID', r->>'ID do pedido relacionado');
    CONTINUE WHEN coalesce(v_ord,'') !~ '^\d{10,}$';
    v_lidas := v_lidas+1; v_pid := fn_tiktok_pedido_id(coalesce(r->>'ID do pedido relacionado', v_ord)); IF v_pid IS NULL THEN v_sem := v_sem+1; END IF;
    SELECT EXISTS(SELECT 1 FROM tiktok_financeiro WHERE tiktok_order_id=v_ord AND tipo_transacao=coalesce(r->>'Tipo de transação','Pedido') AND fase=p_fase AND demonstrativo_id=coalesce(r->>'ID do demonstrativo','')) INTO v_ex;
    INSERT INTO tiktok_financeiro (tiktok_order_id,tipo_transacao,fase,pedido_id,tiktok_sku_id,quantidade,transacao_criada_em,valor_liquidacao,liquidacao_estimada_em,liquidado_em,pago_em,motivo_nao_liquidacao,
      venda_liquida,subtotal_antes_desconto,desconto_vendedor,reembolso_produto,frete_liquido,frete_custo,frete_cliente,frete_coberto_tiktok,frete_devolucao,taxas_impostos,comissao_plataforma,taxa_servico,taxa_sfp,impostos,icms_difal,
      comissao_afiliados,valor_ajuste,motivo_ajuste,pagamento_cliente,reembolso_cliente,demonstrativo_id,pagamento_id,bruto,importacao_id)
    VALUES (v_ord,coalesce(r->>'Tipo de transação','Pedido'),p_fase,v_pid,r->>'ID do SKU',fn_tiktok_num(r->>'Quantidade'),fn_tiktok_ts(r->>'Data de criação da transação'),
      fn_tiktok_num(coalesce(r->>'Valor estimado a ser liquidado', r->>'Valor da liquidação', r->>'Valor liquidado')),fn_tiktok_ts(r->>'Hora estimada de liquidação')::date,fn_tiktok_ts(coalesce(r->>'Data de liquidação', r->>'Hora da liquidação'))::date,fn_tiktok_ts(r->>'Data do pagamento')::date,r->>'Motivos de não liquidação',
      fn_tiktok_num(r->>'Vendas líquidas dos produtos'),fn_tiktok_num(r->>'Subtotal do item antes dos descontos'),fn_tiktok_num(r->>'Descontos financiados pelo vendedor'),fn_tiktok_num(r->>'Reembolsos de produtos'),
      fn_tiktok_num(r->>'Custo líquido de frete'),fn_tiktok_num(r->>'Custo do frete'),fn_tiktok_num(r->>'Taxa de frete paga pelo cliente'),fn_tiktok_num(r->>'Custo de frete coberto pelo TikTok Shop'),fn_tiktok_num(r->>'Custo de frete para devoluções'),
      fn_tiktok_num(r->>'Taxas e impostos'),fn_tiktok_num(r->>'Tarifa de comissão da plataforma'),fn_tiktok_num(r->>'Taxas de serviço'),fn_tiktok_num(r->>'Taxa de serviço do SFP'),fn_tiktok_num(r->>'Impostos'),fn_tiktok_num(r->>'ICMS DIFAL'),
      fn_tiktok_num(r->>'Comissões de afiliados'),fn_tiktok_num(r->>'Valor do ajuste'),nullif(r->>'Motivo do ajuste','/'),fn_tiktok_num(r->>'Pagamento do cliente'),fn_tiktok_num(r->>'Reembolso do cliente'),coalesce(r->>'ID do demonstrativo',''),r->>'ID do pagamento',r,v_imp)
    ON CONFLICT (tiktok_order_id,tipo_transacao,fase,demonstrativo_id) DO UPDATE SET pedido_id=coalesce(excluded.pedido_id,tiktok_financeiro.pedido_id),valor_liquidacao=excluded.valor_liquidacao,liquidacao_estimada_em=excluded.liquidacao_estimada_em,liquidado_em=excluded.liquidado_em,pago_em=excluded.pago_em,
      motivo_nao_liquidacao=excluded.motivo_nao_liquidacao,venda_liquida=excluded.venda_liquida,reembolso_produto=excluded.reembolso_produto,frete_liquido=excluded.frete_liquido,frete_custo=excluded.frete_custo,frete_cliente=excluded.frete_cliente,frete_coberto_tiktok=excluded.frete_coberto_tiktok,frete_devolucao=excluded.frete_devolucao,
      taxas_impostos=excluded.taxas_impostos,comissao_plataforma=excluded.comissao_plataforma,taxa_servico=excluded.taxa_servico,taxa_sfp=excluded.taxa_sfp,impostos=excluded.impostos,icms_difal=excluded.icms_difal,comissao_afiliados=excluded.comissao_afiliados,valor_ajuste=excluded.valor_ajuste,motivo_ajuste=excluded.motivo_ajuste,
      pagamento_cliente=excluded.pagamento_cliente,reembolso_cliente=excluded.reembolso_cliente,pagamento_id=excluded.pagamento_id,bruto=excluded.bruto,importacao_id=v_imp,atualizado_em=now();
    IF v_ex THEN v_atu := v_atu+1; ELSE v_novas := v_novas+1; END IF;
  END LOOP;
  UPDATE tiktok_importacao SET linhas_lidas=v_lidas,linhas_novas=v_novas,linhas_atualizadas=v_atu,linhas_sem_pedido=v_sem,status=CASE WHEN v_sem>0 THEN 'parcial' ELSE 'processado' END,
    avisos=CASE WHEN v_sem>0 THEN jsonb_build_array(v_sem||' transação(ões) sem par no SNCF') ELSE '[]'::jsonb END WHERE id=v_imp;
  RETURN jsonb_build_object('ok',true,'importacao_id',v_imp,'lidas',v_lidas,'novas',v_novas,'atualizadas',v_atu,'sem_pedido',v_sem);
END $function$;

CREATE OR REPLACE FUNCTION public.registrar_devolucao_marketplace(p_pedido_id uuid, p_motivo text, p_motivo_codigo text DEFAULT NULL::text, p_desfecho text DEFAULT 'reembolso'::text, p_valor_credito numeric DEFAULT NULL::numeric, p_nf_devolucao text DEFAULT NULL::text, p_itens jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- MARKETPLACE (10/11/2026; 06/12/2026 canal 'marketplace' + prefixo DEV-MKT-). Reembolso ao cliente é feito pela plataforma;
-- aqui nasce o retorno físico + NF de devolução. Dados da plataforma chegam por tiktok_devolucao (importação).
DECLARE v_operador uuid := auth.uid(); v_ped record; v_dev_id uuid; v_numero text; v_itens int := 0; v_valor numeric; v_nf_id uuid;
BEGIN
  IF p_motivo IS NULL OR length(trim(p_motivo)) < 5 THEN RAISE EXCEPTION 'Motivo da devolução obrigatório (mínimo 5 caracteres)'; END IF;
  IF p_desfecho NOT IN ('haver','troca','reembolso','nenhum') THEN RAISE EXCEPTION 'Desfecho inválido: % (reembolso, troca, haver ou nenhum).', p_desfecho; END IF;
  IF p_motivo_codigo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.parametros WHERE categoria='devolucao_motivo' AND valor=p_motivo_codigo AND ativo) THEN
    RAISE EXCEPTION 'Motivo de devolução inválido ou inativo: %', p_motivo_codigo; END IF;
  SELECT id, id_externo, valor_liquido, itens_json, parceiro_id, recebido_via INTO v_ped FROM public.pedidos WHERE id = p_pedido_id;
  IF NOT FOUND OR v_ped.recebido_via <> 'marketplace' THEN RAISE EXCEPTION 'Pedido de marketplace não encontrado.'; END IF;
  IF EXISTS (SELECT 1 FROM public.devolucao WHERE pedido_id = p_pedido_id AND status <> 'cancelada') THEN
    RAISE EXCEPTION 'O pedido % já tem devolução viva declarada.', v_ped.id_externo; END IF;
  v_valor := coalesce(p_valor_credito, v_ped.valor_liquido);
  v_numero := public.fn_devolucao_gerar_numero('marketplace', p_pedido_id, NULL);
  v_nf_id := public.fn_devolucao_resolver_nf_original(p_pedido_id, NULL);
  INSERT INTO public.devolucao (numero, canal, tipo, pedido_id, parceiro_id, status, motivo_codigo, motivo_texto, desfecho, nf_devolucao, valor_credito, criado_por, observacao, nf_original_id, fiscal_acao, destino_retorno)
  VALUES (v_numero, 'marketplace', CASE WHEN p_itens IS NULL THEN 'total' ELSE 'parcial' END, p_pedido_id, v_ped.parceiro_id, 'aguardando_retorno',
          p_motivo_codigo, p_motivo, p_desfecho, p_nf_devolucao, v_valor, v_operador,
          'Declarada no SNCF (pedido de marketplace '||v_ped.id_externo||'). Reembolso ao cliente é feito pelo marketplace.',
          v_nf_id, CASE WHEN v_nf_id IS NOT NULL THEN 'nf_devolucao' END, (SELECT id FROM public.centro_distribuicao WHERE codigo='XPM-SC'))
  RETURNING id INTO v_dev_id;
  INSERT INTO public.devolucao_item (devolucao_id, sku, descricao, qtd_declarada, valor_unitario)
  SELECT v_dev_id, btrim(x->>'sku'), x->>'descricao', (x->>'quantidade')::numeric, (x->>'valor_unitario')::numeric
    FROM jsonb_array_elements(coalesce(p_itens, v_ped.itens_json, '[]'::jsonb)) x
   WHERE btrim(coalesce(x->>'sku','')) <> '' AND coalesce((x->>'quantidade')::numeric,0) > 0;
  GET DIAGNOSTICS v_itens = ROW_COUNT;
  UPDATE public.tiktok_devolucao SET devolucao_id = v_dev_id, atualizado_em = now() WHERE pedido_id = p_pedido_id AND devolucao_id IS NULL;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (p_pedido_id, 'devolucao', v_numero||' · devolução declarada: '||btrim(p_motivo), jsonb_build_object('devolucao_id', v_dev_id, 'desfecho', p_desfecho), false);
  RETURN jsonb_build_object('ok', true, 'devolucao_id', v_dev_id, 'devolucao_numero', v_numero, 'pedido', v_ped.id_externo,
    'itens_declarados', v_itens, 'nf_original_id', v_nf_id,
    'aviso', CASE WHEN v_itens = 0 THEN 'Nenhum item com SKU — declare os itens à mão.' ELSE 'Fila de conferência física acesa com '||v_itens||' item(ns).' END);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_processo_devolucao_devidas()
 RETURNS TABLE(passo_codigo text, canal text, caso_tipo text, caso_id uuid, ref text, titulo text, descricao text, base_data date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with pr as (select id from processos where codigo='F-POP-006'),
feito as (
  select s.codigo, l.caso_id from processo_tarefa l join processo_passo s on s.id=l.passo_id join sncf_tarefas t on t.id=l.tarefa_id
  where s.processo_id=(select id from pr) and t.status='concluida' and l.fechada_por is null
),
rast as (
  select r.id, r.pedido_id, r.codigo_rastreio, r.status_atual, r.estado_canonico, r.data_ultima_atualizacao::date dt, 'rastreio'::text caso_tipo,
    case when exists (select 1 from marketplace_loja mk where p.id_externo like mk.codigo||'-%') then 'marketplace' when p.origem='ecommerce' then 'b2c' when p.origem='venda_direta' then 'site_sp' when p.origem='fop' then 'b2b' end canal
  from public.vw_pedido_rastreio_vigente r join pedidos p on p.id=r.pedido_id
  where coalesce(r.entregue,false)=false and p.origem in ('ecommerce','venda_direta','fop')
  union all
  select t.id, t.pedido_id, 'NF '||t.nf_numero, case when x.parada then 'Previsão de entrega vencida em '||to_char(t.previsao_entrega,'DD/MM')||' · '||coalesce(t.ocorrencia_ativa, t.status, 'sem status') else coalesce(o.descricao, t.ocorrencia_ativa, t.status, 'sem status') end,
    case when t.eh_devolucao then 'devolucao' when x.parada then 'excecao' else o.estado_canonico end, case when x.parada then x.limite else coalesce(t.ocorrencia_data, t.atualizado_em)::date end, 'rastreio_nf'::text,
    case when exists (select 1 from marketplace_loja mk where p.id_externo like mk.codigo||'-%') then 'marketplace' when p.origem='ecommerce' then 'b2c' when p.origem='venda_direta' then 'site_sp' when p.origem='fop' then 'b2b' end
  from transp_rastreio_nf t join pedidos p on p.id=t.pedido_id
  left join transp_ocorrencia_tipo o on o.transportadora_id=t.transportadora_id and o.codigo=t.ocorrencia_codigo
  left join lateral (select l.limite, (l.limite < current_date and t.data_entrega is null and not coalesce(t.eh_devolucao,false) and coalesce(t.status,'') not ilike 'finalizado' and coalesce(o.estado_canonico,'') not in ('excecao','devolucao','entregue')) parada
    from (select (select fn_dia_util_add(t.previsao_entrega::date, g.valor::int) from processo_regra g where g.codigo='DEV-PRZ-TOLERANCIA-PREVISAO' and g.ativo and t.previsao_entrega is not null) limite) l) x on true
  where (t.data_entrega is null or (t.eh_devolucao and t.ocorrencia_data > now() - interval '60 days')) and p.origem in ('ecommerce','venda_direta','fop')
),
falha as (
  select * from rast where (estado_canonico='excecao' and status_atual not ilike 'Etiqueta expirada%' and status_atual not ilike 'Saída para entrega cancelada%') or estado_canonico='aguardando_retirada'
),
voltando_sem_dev as (
  select * from rast r where r.estado_canonico='devolucao' and r.canal in ('b2b','site_sp','marketplace')
    and not exists (select 1 from devolucao d where d.pedido_id=r.pedido_id and d.cancelado_em is null)
),
dev as (
  select f.*, d.rastreio_reverso,
    (d.nao_entregue or (d.rastreio_reverso is null and coalesce(f.e2_reversa,false) and not coalesce(f.sem_retorno_fisico,false))) nao_entregue, d.nao_entregue marcado_nao_entregue, d.nf_dev_status, fn_devolucao_nf_emitente(d.id) emitente,
    (select max(r.data_ultima_atualizacao)::date from pedido_rastreamento r where r.codigo_rastreio=f.rastreio_efetivo) rast_dt,
    exists(select 1 from shopify_reembolsos sr where sr.order_id::text=d.shopify_pedido_id::text) refund_feito,
    (f.rastreio_status is not null or d.reversa_status_cod = 3 or d.reversa_status ilike 'postado%') postada
  from vw_devolucao_funil f join devolucao d on d.id=f.id
  where f.canal in ('b2c','b2b','site_sp','marketplace') and d.finalidade='devolucao' and f.status_efetivo not in ('cancelada','encerrada')
)
select 'triar_motivo',canal,caso_tipo,id,codigo_rastreio,'Entrega falhou — triar o motivo · '||codigo_rastreio,
  'Rastreio '||codigo_rastreio||': '||status_atual||' (desde '||to_char(dt,'DD/MM')||E').\nO que fazer: marcar o motivo (endereço, ausente, aguardando retirada, recusado) e concluir a tarefa; a próxima vai para quem fala com o cliente.\nBancada: Logística › Entregas.', dt from falha
union all
select 'falar_cliente',f.canal,f.caso_tipo,f.id,f.codigo_rastreio,'Entrega falhou — falar com o cliente · '||f.codigo_rastreio,
  'Rastreio '||f.codigo_rastreio||': '||f.status_atual||E'.\nO que fazer: confirmar o endereço ou avisar da retirada (2 tentativas). Concluir com o que o cliente respondeu; a próxima vai para a Logística acionar a transportadora.', current_date
  from falha f where exists(select 1 from feito x where x.codigo='triar_motivo' and x.caso_id=f.id)
union all
select 'acionar_transportadora',f.canal,f.caso_tipo,f.id,f.codigo_rastreio,'Entrega falhou — acionar a transportadora · '||f.codigo_rastreio,
  'Rastreio '||f.codigo_rastreio||E'.\nO que fazer: corrigir o endereço ou pedir nova tentativa, conforme a resposta do cliente. A tarefa fecha sozinha quando o rastreio mostrar entregue ou voltando.', current_date
  from falha f where exists(select 1 from feito x where x.codigo='falar_cliente' and x.caso_id=f.id)
union all
select 'decidir_desfecho','b2b',caso_tipo,id,codigo_rastreio,'Pedido B2B voltando — decidir com o cliente · '||codigo_rastreio,
  'Rastreio '||codigo_rastreio||': '||status_atual||' ('||to_char(dt,'DD/MM')||E'). O pedido não foi entregue e não há devolução aberta.\nO que fazer: combinar com o cliente — reenviar ou cancelar (regra DEV-REG-B2B-VOLTANDO). Se cancelar, abrir a devolução em Cobrança › Títulos. Concluir com a decisão.', dt
  from voltando_sem_dev where canal='b2b'
union all
select 'acompanhar_retorno','marketplace',caso_tipo,id,codigo_rastreio,'Pacote de marketplace voltando — acompanhar · '||codigo_rastreio,
  'Rastreio '||codigo_rastreio||': '||status_atual||' ('||to_char(dt,'DD/MM')||E').\nPedido de marketplace: a plataforma fala com o cliente e devolve o dinheiro (regra DEV-REG-MARKETPLACE).\nO que fazer: acompanhar a chegada do pacote e avisar quem recebe. A devolução é declarada no pedido quando a entrada de marketplace existir. Concluir quando o pacote chegar.', dt
  from voltando_sem_dev where canal='marketplace'
union all
select 'abrir_devolucao','site_sp',caso_tipo,id,codigo_rastreio,'Pacote do Site SP voltando — abrir a devolução · '||codigo_rastreio,
  'Rastreio '||codigo_rastreio||': '||status_atual||' ('||to_char(dt,'DD/MM')||E').\nO que fazer: abrir o cancelamento com NF em Pedidos Site SP. O estorno ao cliente segue a regra DEV-REG-NAO-ENTREGUE. A tarefa fecha sozinha quando a devolução existir.', dt
  from voltando_sem_dev where canal='site_sp'
union all
select 'decidir_desfecho','b2b','devolucao',id,numero,'Decidir o desfecho com o cliente · '||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nDevolução aberta sem desfecho.\nO que fazer: decidir com o cliente e registrar na devolução. A tarefa fecha sozinha quando o desfecho for escolhido.', criado_em::date
  from dev where canal='b2b' and desfecho='nenhum' and exists (select 1 from devolucao dd join titulo_a_receber t on t.pedido_id=dd.pedido_id where dd.id=dev.id and t.status='pago')
union all
select 'reembolsar',canal,'devolucao',id,numero,
  case canal when 'b2b' then 'Abater da dívida ou gerar crédito · ' when 'site_sp' then 'Estornar o cliente · ' else 'Reembolsar o cliente · ' end||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\n'||
  case when canal='b2b' then 'Devolução conferida no CD. Abater do título ou gerar o crédito, conforme o desfecho.'
       when nao_entregue then 'Pedido NÃO ENTREGUE: o pacote está voltando. Regra DEV-REG-NAO-ENTREGUE: devolver o dinheiro agora, sem esperar retorno nem conferência.'
       else 'Devolução conferida. Devolver o dinheiro ao cliente.' end||
  E'\nA tarefa fecha sozinha quando o dinheiro sair de fato (confirmação do Mercado Pago no extrato, estorno no cartão ou lançamento do extrato vinculado à devolução). Reembolso lançado na Shopify e recusado pelo Mercado Pago não fecha.\nBancada: Devoluções.', criado_em::date
  from dev where not coalesce(e6_ressarcida,false) and (
    (canal='b2c' and ((nao_entregue and desfecho in ('nenhum','reembolso')) or (coalesce(e4_conferida,false) and desfecho='reembolso')))
    or (canal='site_sp' and ((nao_entregue and desfecho in ('nenhum','reembolso')) or (coalesce(e4_conferida,false) and desfecho='reembolso')))
    or (canal='b2b' and coalesce(e4_conferida,false) and desfecho in ('abater_divida','haver','reembolso')))
union all
select 'cobrar_termo',canal,'devolucao',id,numero,'Cobrar o termo de retorno da XPM · '||numero,
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nRastreio '||coalesce(rastreio_efetivo,'')||': '||coalesce(rastreio_status,'mercadoria não entregue, NF de devolução autorizada')||' em '||coalesce(to_char(rast_dt,'DD/MM'),'?')||E'. O CD ainda não mandou o termo.'||case when not coalesce(e5_nf_resolvida,false) and coalesce(nf_dev_status,'')<>'autorizada' then E'\nA XPM só manda o termo depois da NF de devolução: a NF sai primeiro (o sistema gera e transmite sozinho).' else '' end||E'\nO que fazer: pedir à XPM o termo de conferência deste retorno (e-mail para termo@xpm.fetelycorp.com.br). A tarefa fecha sozinha quando o termo entrar (conferência registrada).', coalesce(greatest(rast_dt, recebido_em::date, (select x.nf_dev_atualizado_em::date from devolucao x where x.id=dev.id and x.nf_dev_status='autorizada')), criado_em::date)
  from dev where canal in ('b2c','b2b','marketplace') and not coalesce(e4_conferida,false) and not coalesce(sem_retorno_fisico,false) and coalesce(destino_codigo,'XPM-SC') like 'XPM%' and (coalesce(e3_recebida,false) or rastreio_status ilike 'Objeto entregue ao%' or (marcado_nao_entregue and nf_dev_status='autorizada'))
union all
select 'nf_entrada',canal,'devolucao',id,numero,
  case when emitente='cliente' then 'Cobrar a NF de devolução do cliente · ' when marcado_nao_entregue then 'Emitir a NF de devolução (Fetely) · ' else 'NF de entrada da devolução · ' end||numero,
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\n'||
  case when emitente='cliente' then 'Quem emite a NF de devolução é o cliente. O que fazer: cobrar a NF e vincular na devolução.' when marcado_nao_entregue then 'Mercadoria NÃO ENTREGUE ao cliente: a Fetely emite a NF de devolução agora, com os itens da NF original, sem esperar o retorno. O que fazer: no painel da devolução, Gerar NF de devolução (rascunho no Bling) e transmitir. Com a NF autorizada, a XPM manda o termo.' when canal='b2b' then 'No B2B o cliente emite a NF de devolução. O que fazer: cobrar a NF e vincular na devolução.' when destino_codigo like 'XPM%' and not coalesce(e4_conferida,false) then 'Retorno recebido na XPM: a NF de devolução sai antes do termo (a XPM só manda o termo depois da NF). O sistema gera e transmite sozinho; se não sair, gerar no painel da devolução.' else 'Retorno conferido; falta a NF de entrada.' end||
  E'\nBancada: Devoluções. A tarefa fecha sozinha quando a NF estiver vinculada.', coalesce(case when emitente<>'cliente' then recebido_em::date end, criado_em::date)
  from dev where not coalesce(e5_nf_resolvida,false) and (fiscal_acao='nf_devolucao' or canal<>'b2b') and (
    emitente='cliente'
    or marcado_nao_entregue
    or coalesce(e4_conferida,false)
    or (destino_codigo like 'XPM%' and coalesce(e3_recebida,false)))
union all
select 'nf_divergente_termo',canal,'devolucao',id,numero,'Termo da XPM diferente da NF de devolução · '||numero,
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nA NF de devolução saiu antes do termo (regra da XPM) com '||coalesce(qtd_declarada,0)||' un; a conferência registrou '||coalesce(qtd_retornada,0)||E' un.\nO que fazer: acertar o fiscal da diferença e concluir com nota.\nBancada: Devoluções.', current_date
  from dev where destino_codigo like 'XPM%' and coalesce(e4_conferida,false) and nf_dev_status='autorizada' and coalesce(qtd_pendente,0)>0
union all
select 'definir_desfecho_b2c','b2c','devolucao',id,numero,'Decidir o desfecho com o cliente · '||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nDevolução aberta sem desfecho.\nO que fazer: combinar com o cliente — reembolso, troca ou crédito — e registrar em "Decidir desfecho" na devolução. A tarefa fecha sozinha quando o desfecho for escolhido.\nBancada: Devoluções.', criado_em::date
  from dev where canal='b2c' and desfecho='nenhum' and not coalesce(marcado_nao_entregue,false)
union all
select 'enviar_etiqueta',canal,'devolucao',id,numero,'Enviar etiqueta reversa ao cliente · '||numero,
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nO que fazer: gerar a etiqueta reversa (ou combinar a coleta), avisar o cliente e registrar o código na devolução.', criado_em::date
  from dev where canal<>'marketplace' and not nao_entregue and not coalesce(e2_reversa,false) and rastreio_reverso is null and not coalesce(sem_retorno_fisico,false) and not coalesce(e3_recebida,false)
union all
select 'acompanhar_postagem',canal,'devolucao',id,numero,'Cliente ainda não postou a devolução · '||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nEtiqueta reversa '||rastreio_reverso||E' enviada e ainda sem postagem.\nO que fazer: lembrar o cliente. A tarefa fecha sozinha quando o rastreio mostrar a postagem.', criado_em::date
  from dev where canal<>'marketplace' and rastreio_reverso is not null and not postada and not coalesce(e3_recebida,false)
    and not (coalesce(dias_desde,0) >= coalesce((select g.valor from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo), 2147483647))
union all
-- reversa.prazo_vencido: reversa registrada, sem postagem (nem SRO nem pré-postagem Postado), não recebida e aberta há >= DEV-PRZ-SEM-POSTAGEM dias.
-- Fecha quando a devolução é cancelada (sai de dev), o cliente posta (rastreio_status) ou ela é recebida.
select 'encerrar_sem_postagem',canal,'devolucao',id,numero,'Cliente não postou no prazo — confirmar e cancelar · '||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nEtiqueta reversa '||rastreio_reverso||' sem postagem há '||coalesce(dias_desde,0)||' dias (prazo: '||(select g.valor::int from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo)||E' dias, regra DEV-PRZ-SEM-POSTAGEM).\nO que fazer: confirmar com o cliente; se ele não vai devolver, cancelar a devolução. Fecha sozinha quando a devolução for cancelada ou o cliente postar.\nBancada: Devoluções.', current_date
  from dev where canal<>'marketplace' and rastreio_reverso is not null and not postada and not coalesce(e3_recebida,false)
    and coalesce(dias_desde,0) >= (select g.valor from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo)
union all
select 'cancelar_nf',f.canal,'devolucao',f.id,f.numero,'Cancelar a NF no Bling · '||f.numero||' · NF '||coalesce(n.numero::text,'?'),
  f.numero||' · pedido '||coalesce(f.pedido_ref,'')||' · '||coalesce(f.cliente,'')||E'.\nNF '||coalesce(n.numero::text,'?')||' autorizada em '||coalesce(to_char(n.autorizada_em at time zone 'America/Sao_Paulo','DD/MM HH24:MI'),'?')||'. '||
  case when n.autorizada_em + interval '24 hours' > now() then 'Pode ser cancelada até '||to_char((n.autorizada_em + interval '24 hours') at time zone 'America/Sao_Paulo','DD/MM HH24:MI')||'.' else 'O prazo de 24 horas já passou: não dá mais para cancelar; o caso segue por NF de entrada.' end||
  E'\nRegra DEV-PRZ-CANCELAR-NF. A tarefa fecha sozinha quando a NF estiver resolvida.', coalesce(n.autorizada_em, f.criado_em)::date
  from vw_devolucao_funil f join devolucao d on d.id=f.id left join nfs_emitidas n on n.id=d.nf_original_id
  where f.canal in ('b2c','b2b','site_sp','marketplace') and f.status_efetivo not in ('cancelada','encerrada') and d.fiscal_acao='cancelar_nf' and not coalesce(f.e5_nf_resolvida,false)
union all
select 'liberar_quarentena',d.canal,'devolucao',q.devolucao_id,q.devolucao_numero,'Liberar quarentena · '||q.devolucao_numero,
  q.devolucao_numero||' · '||coalesce(max(q.cliente),'')||E'.\nEm quarentena: '||string_agg(q.saldo||' un · '||q.produto||' ('||q.centro||')', '; ')||E'.\nO que fazer: decidir estoque bom ou descarte. A tarefa fecha sozinha quando o saldo em quarentena zerar.', max(q.ultimo_mov)::date
  from vw_quarentena_fila q join devolucao d on d.id=q.devolucao_id where d.canal in ('b2c','b2b','site_sp','marketplace') and q.saldo>0 group by q.devolucao_id, q.devolucao_numero, d.canal
union all
-- MARKETPLACE (06/12/2026): fatos vêm do espelho da plataforma (tiktok_devolucao / tiktok_financeiro)
select 'reembolso_plataforma','marketplace','devolucao',m.devolucao_id,m.numero,'Reembolso pela plataforma · '||m.numero,
  m.numero||' · pedido '||coalesce(m.pedido_ref,'')||E'.\nA plataforma reembolsa o cliente sozinha. A tarefa fecha quando o relatório de devoluções trouxer a data do reembolso (subir o arquivo do Seller Center).', d.criado_em::date
  from vw_devolucao_marketplace m join devolucao d on d.id=m.devolucao_id where m.reembolsado_em is null and d.status not in ('cancelada','encerrada')
union all
select 'acompanhar_retorno','marketplace','devolucao',m.devolucao_id,m.numero,'Pacote voltando pela plataforma · '||m.numero||coalesce(' · '||m.rastreio_reverso,''),
  m.numero||' · pedido '||coalesce(m.pedido_ref,'')||E'.\nRastreio reverso '||coalesce(m.rastreio_reverso,'(ainda sem rastreio no relatório)')||' · status na plataforma: '||coalesce(m.status_devolucao,'?')||' / '||coalesce(m.substatus_devolucao,'?')||E'.\nRetorno para a XPM-SC (regra TIK-RETORNO-XPM). A tarefa fecha quando a XPM registrar a entrada do pacote.', d.criado_em::date
  from vw_devolucao_marketplace m join devolucao d on d.id=m.devolucao_id join vw_devolucao_funil f on f.id=d.id
  where d.status not in ('cancelada','encerrada') and not coalesce(f.e3_recebida,false) and not coalesce(d.sem_retorno_fisico,false)
union all
select 'aceitar_ou_recorrer','marketplace','devolucao',m.devolucao_id,m.numero,'Aceitar ou recorrer na plataforma · '||m.numero,
  m.numero||' · pedido '||coalesce(m.pedido_ref,'')||E'.\nPacote conferido na XPM ('||coalesce(f.qtd_retornada,0)||' de '||coalesce(f.qtd_declarada,0)||E' un).\nO que fazer: se voltou certo, aceitar o pacote na plataforma; se faltou ou veio errado, recorrer dentro do prazo da plataforma. A tarefa fecha quando o relatório trouxer o aceite ou o recurso.', coalesce(f.recebido_em::date, d.criado_em::date)
  from vw_devolucao_marketplace m join devolucao d on d.id=m.devolucao_id join vw_devolucao_funil f on f.id=d.id
  where d.status not in ('cancelada','encerrada') and coalesce(f.e4_conferida,false) and not m.aceita_na_plataforma and not m.recurso_aberto
union all
select 'indenizacao','marketplace','devolucao',m.devolucao_id,m.numero,'Indenização da plataforma · '||m.numero,
  m.numero||' · pedido '||coalesce(m.pedido_ref,'')||E'.\nRecurso aberto na plataforma (status: '||coalesce(m.status_recurso, m.status_disputa,'?')||E'). Acompanhar até a indenização ser paga. Fecha pelo relatório.', d.criado_em::date
  from vw_devolucao_marketplace m join devolucao d on d.id=m.devolucao_id where d.status not in ('cancelada','encerrada') and m.recurso_aberto and not m.indenizacao_paga
union all
select 'conferir_repasse','marketplace','devolucao',m.devolucao_id,m.numero,'Conferir o repasse da plataforma · '||m.numero,
  m.numero||' · pedido '||coalesce(m.pedido_ref,'')||E'.\nPlataforma reembolsou o cliente em '||to_char(m.reembolsado_em,'DD/MM')||'. Repasse estimado: R$ '||coalesce(to_char(m.repasse_estimado,'FM999G990D00'),'?')||coalesce(' ('||m.motivo_nao_liquidacao||')','')||E'.\nO que fazer: conferir no financeiro da plataforma o desconto deste pedido (frete de ida R$ '||coalesce(to_char(abs(m.frete_custo),'FM999G990D00'),'?')||', frete da devolução R$ '||coalesce(to_char(abs(m.frete_devolucao),'FM999G990D00'),'?')||', comissão e taxas R$ '||coalesce(to_char(abs(m.taxas_impostos),'FM999G990D00'),'?')||E'). Concluir com nota; fecha sozinha quando o demonstrativo liquidado entrar.', m.reembolsado_em::date
  from vw_devolucao_marketplace m join devolucao d on d.id=m.devolucao_id where d.status not in ('cancelada','encerrada') and m.reembolsado_em is not null and m.repasse_liquidado is null
union all
select 'lembrete_arquivo_tiktok','marketplace','lembrete_tiktok','7e1f0c00-0000-4000-8000-00000000071c'::uuid,'TIKTOK','Subir os relatórios do TikTok (devoluções, pedidos, em espera)',
  'Há '||(select count(*) from devolucao dd where dd.canal='marketplace' and dd.status not in ('cancelada','encerrada'))||' devolução(ões) de marketplace aberta(s) e o último arquivo do Seller Center entrou em '||coalesce(to_char((select max(importado_em) from tiktok_importacao),'DD/MM'),'nunca')||E'.\nO que fazer: exportar no Seller Center os relatórios de devoluções, pedidos e financeiro "Em espera" e subir em Pedidos Marketplace › Importar TikTok. A tarefa fecha quando um arquivo entrar.', current_date
  where exists (select 1 from devolucao dd where dd.canal='marketplace' and dd.status not in ('cancelada','encerrada'))
    and (select count(*) from generate_series(coalesce((select max(importado_em)::date from tiktok_importacao),'2000-01-01'::date)+1, current_date, '1 day') d where extract(isodow from d) < 6) >= (select g.valor::int from processo_regra g where g.codigo='TIK-LEMBRETE-ARQUIVO' and g.ativo)
$function$;

GRANT EXECUTE ON FUNCTION public.fn_tiktok_importar_pedidos(text,jsonb,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_tiktok_importar_devolucoes(text,jsonb,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_tiktok_importar_financeiro(text,text,jsonb,text) TO authenticated;

CREATE OR REPLACE VIEW public.vw_devolucao_marketplace WITH (security_invoker=true) AS
 SELECT d.id AS devolucao_id,
    d.numero,
    d.pedido_id,
    p.id_externo AS pedido_ref,
    t.tiktok_return_id,
    t.tiktok_order_id,
    t.status_devolucao,
    t.substatus_devolucao,
    t.rastreio_reverso,
    t.reembolsado_em,
    t.valor_unitario * COALESCE(t.quantidade, 1::numeric) AS valor_reembolsado,
    t.status_disputa,
    t.status_recurso,
    t.status_indenizacao,
    t.valor_indenizacao,
    t.atualizado_em AS plataforma_atualizado_em,
    fe.valor_liquidacao AS repasse_estimado,
    fe.motivo_nao_liquidacao,
    fe.frete_devolucao,
    fe.frete_custo,
    fe.comissao_plataforma,
    fe.taxas_impostos,
    fl.valor_liquidacao AS repasse_liquidado,
    fl.liquidado_em,
    (lower(COALESCE(t.status_devolucao, ''::text)) = ANY (ARRAY['returned'::text, 'refunded'::text, 'completed'::text, 'closed'::text])) OR lower(COALESCE(t.substatus_devolucao, ''::text)) ~~ '%return%accept%'::text OR lower(COALESCE(t.substatus_devolucao, ''::text)) ~~ '%aceit%'::text AS aceita_na_plataforma,
    t.status_recurso IS NOT NULL OR t.status_disputa IS NOT NULL AS recurso_aberto,
    lower(COALESCE(t.status_indenizacao, ''::text)) = ANY (ARRAY['paid'::text, 'pago'::text, 'completed'::text, 'concluído'::text, 'concluido'::text]) AS indenizacao_paga,
    ( SELECT max(i.importado_em) AS max
           FROM tiktok_importacao i) AS ultima_importacao_em
   FROM devolucao d
     JOIN pedidos p ON p.id = d.pedido_id
     LEFT JOIN tiktok_devolucao t ON t.devolucao_id = d.id
     LEFT JOIN LATERAL ( SELECT f.id,
            f.tiktok_order_id,
            f.tipo_transacao,
            f.fase,
            f.pedido_id,
            f.tiktok_sku_id,
            f.quantidade,
            f.transacao_criada_em,
            f.valor_liquidacao,
            f.liquidacao_estimada_em,
            f.liquidado_em,
            f.pago_em,
            f.motivo_nao_liquidacao,
            f.venda_liquida,
            f.subtotal_antes_desconto,
            f.desconto_vendedor,
            f.reembolso_produto,
            f.frete_liquido,
            f.frete_custo,
            f.frete_cliente,
            f.frete_coberto_tiktok,
            f.frete_devolucao,
            f.taxas_impostos,
            f.comissao_plataforma,
            f.taxa_servico,
            f.taxa_sfp,
            f.impostos,
            f.icms_difal,
            f.comissao_afiliados,
            f.valor_ajuste,
            f.motivo_ajuste,
            f.pagamento_cliente,
            f.reembolso_cliente,
            f.demonstrativo_id,
            f.pagamento_id,
            f.bruto,
            f.importacao_id,
            f.primeira_vez_em,
            f.atualizado_em
           FROM tiktok_financeiro f
          WHERE f.pedido_id = d.pedido_id AND f.fase = 'em_espera'::text
          ORDER BY f.atualizado_em DESC
         LIMIT 1) fe ON true
     LEFT JOIN LATERAL ( SELECT f.id,
            f.tiktok_order_id,
            f.tipo_transacao,
            f.fase,
            f.pedido_id,
            f.tiktok_sku_id,
            f.quantidade,
            f.transacao_criada_em,
            f.valor_liquidacao,
            f.liquidacao_estimada_em,
            f.liquidado_em,
            f.pago_em,
            f.motivo_nao_liquidacao,
            f.venda_liquida,
            f.subtotal_antes_desconto,
            f.desconto_vendedor,
            f.reembolso_produto,
            f.frete_liquido,
            f.frete_custo,
            f.frete_cliente,
            f.frete_coberto_tiktok,
            f.frete_devolucao,
            f.taxas_impostos,
            f.comissao_plataforma,
            f.taxa_servico,
            f.taxa_sfp,
            f.impostos,
            f.icms_difal,
            f.comissao_afiliados,
            f.valor_ajuste,
            f.motivo_ajuste,
            f.pagamento_cliente,
            f.reembolso_cliente,
            f.demonstrativo_id,
            f.pagamento_id,
            f.bruto,
            f.importacao_id,
            f.primeira_vez_em,
            f.atualizado_em
           FROM tiktok_financeiro f
          WHERE f.pedido_id = d.pedido_id AND (f.fase = ANY (ARRAY['liquidado'::text, 'pago'::text]))
          ORDER BY f.atualizado_em DESC
         LIMIT 1) fl ON true
  WHERE d.canal = 'marketplace'::text;
GRANT SELECT ON public.vw_devolucao_marketplace TO authenticated;

-- devolucao_reversa_origem_check vive em public.devolucao (coluna reversa_origem)
DO $do$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='devolucao_reversa_origem_check'
                 AND conrelid='public.devolucao'::regclass
                 AND pg_get_constraintdef(oid) LIKE '%plataforma%') THEN
    ALTER TABLE public.devolucao DROP CONSTRAINT IF EXISTS devolucao_reversa_origem_check;
    ALTER TABLE public.devolucao ADD CONSTRAINT devolucao_reversa_origem_check
      CHECK (reversa_origem = ANY (ARRAY['bling'::text, 'correios'::text, 'cliente_postou'::text, 'plataforma'::text])) NOT VALID;
  END IF;
END $do$;

INSERT INTO public.devolucao_canal ("codigo", "rotulo", "tabela_pedido", "exige_lastro_financeiro", "prefixo_numero", "ordem", "ativo", "descricao", "natureza_devolucao_bling_id")
SELECT s."codigo", s."rotulo", s."tabela_pedido", s."exige_lastro_financeiro", s."prefixo_numero", s."ordem", s."ativo", s."descricao", s."natureza_devolucao_bling_id" FROM jsonb_populate_record(NULL::public.devolucao_canal, E'{"codigo": "marketplace", "rotulo": "Marketplace", "tabela_pedido": "pedidos", "exige_lastro_financeiro": false, "prefixo_numero": "DEV-MKT-", "ordem": 40, "ativo": true, "descricao": "Pedido de marketplace (TIK-/ML-/SPE-, recebido_via=marketplace). A plataforma fala com o cliente e reembolsa; aqui nascem o retorno f\\u00edsico (XPM-SC para TikTok), a NF de devolu\\u00e7\\u00e3o e a confer\\u00eancia do repasse. Dados da plataforma entram por importa\\u00e7\\u00e3o (tiktok_*). 06/12/2026 Fl\\u00e1vio.", "natureza_devolucao_bling_id": 15110073810}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.devolucao_canal t WHERE t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.devolucao_canal_origem ("origem", "canal", "descricao")
SELECT s."origem", s."canal", s."descricao" FROM jsonb_populate_record(NULL::public.devolucao_canal_origem, '{"origem": "marketplace", "canal": "marketplace", "descricao": "Pedido de marketplace nascido do Bling (TIK-/ML-/SPE-)."}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.devolucao_canal_origem t WHERE t."origem" IS NOT DISTINCT FROM s."origem" AND t."canal" IS NOT DISTINCT FROM s."canal")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_regra ("id", "codigo", "processo_id", "nome", "valor", "unidade", "valor_texto", "conta_a_partir_de", "definido_por", "definido_em", "motivo", "ativo", "created_at", "updated_at")
SELECT s."id", s."codigo", s."processo_id", s."nome", s."valor", s."unidade", s."valor_texto", s."conta_a_partir_de", s."definido_por", s."definido_em", s."motivo", s."ativo", s."created_at", s."updated_at" FROM jsonb_populate_record(NULL::public.processo_regra, E'{"id": "d0e6f677-a12c-434e-99bc-2ea9e73e158f", "codigo": "TIK-LEMBRETE-ARQUIVO", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "nome": "TikTok: lembrar de subir o relat\\u00f3rio", "valor": 2, "unidade": "dias_uteis", "valor_texto": null, "conta_a_partir_de": "\\u00faltima importa\\u00e7\\u00e3o do TikTok", "definido_por": "Fl\\u00e1vio Simeliovich", "definido_em": "2026-12-06", "motivo": "Sem API: enquanto houver devolu\\u00e7\\u00e3o TikTok aberta e nenhum arquivo subido h\\u00e1 2 dias \\u00fateis, abre tarefa em Opera\\u00e7\\u00f5es. 06/12/2026 Fl\\u00e1vio.", "ativo": true, "created_at": "2026-12-06T05:19:48.510226-03:00", "updated_at": "2026-12-06T05:19:48.510226-03:00"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_regra t WHERE t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_regra ("id", "codigo", "processo_id", "nome", "valor", "unidade", "valor_texto", "conta_a_partir_de", "definido_por", "definido_em", "motivo", "ativo", "created_at", "updated_at")
SELECT s."id", s."codigo", s."processo_id", s."nome", s."valor", s."unidade", s."valor_texto", s."conta_a_partir_de", s."definido_por", s."definido_em", s."motivo", s."ativo", s."created_at", s."updated_at" FROM jsonb_populate_record(NULL::public.processo_regra, E'{"id": "ca76f55a-900a-45c4-bd58-6b535fc42058", "codigo": "TIK-RETORNO-XPM", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "nome": "TikTok: devolu\\u00e7\\u00e3o volta para a XPM em SC", "valor": null, "unidade": "texto", "valor_texto": "TikTok: devolu\\u00e7\\u00e3o volta para a XPM em SC; confer\\u00eancia pelo termo da XPM.", "conta_a_partir_de": "abertura da devolu\\u00e7\\u00e3o", "definido_por": "Fl\\u00e1vio Simeliovich", "definido_em": "2026-12-06", "motivo": "Pedido TikTok sai da XPM-SC; o retorno volta para l\\u00e1 e a confer\\u00eancia \\u00e9 o termo da XPM, igual ao B2C. 06/12/2026 Fl\\u00e1vio.", "ativo": true, "created_at": "2026-12-06T05:19:48.510226-03:00", "updated_at": "2026-12-06T05:19:48.510226-03:00"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_regra t WHERE t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_passo ("id", "processo_id", "ordem", "nome", "descricao", "atribuicao_id", "condicional", "ativo", "criado_por", "created_at", "updated_at", "quem_executa", "accountable_pessoa_id", "codigo", "area_id", "trecho", "canal", "fato_inicio", "fato_fim", "regra_prazo_codigo", "fecha_por", "o_que_falta")
SELECT s."id", s."processo_id", s."ordem", s."nome", s."descricao", s."atribuicao_id", s."condicional", s."ativo", s."criado_por", s."created_at", s."updated_at", s."quem_executa", s."accountable_pessoa_id", s."codigo", s."area_id", s."trecho", s."canal", s."fato_inicio", s."fato_fim", s."regra_prazo_codigo", s."fecha_por", s."o_que_falta" FROM jsonb_populate_record(NULL::public.processo_passo, E'{"id": "a69f97d2-9aa0-465e-978f-551377cfddae", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "ordem": 937, "nome": "Reembolso feito pela plataforma", "descricao": "A plataforma reembolsa o cliente sozinha; o SNCF s\\u00f3 registra. Fecha quando o relat\\u00f3rio de devolu\\u00e7\\u00f5es traz a data do reembolso.", "atribuicao_id": null, "condicional": false, "ativo": true, "criado_por": null, "created_at": "2026-12-06T05:19:48.510226-03:00", "updated_at": "2026-12-06T05:19:48.510226-03:00", "quem_executa": "time", "accountable_pessoa_id": null, "codigo": "reembolso_plataforma", "area_id": "c752fdfe-cdcc-47ad-9c97-5cb3777efe36", "trecho": "retornando", "canal": "marketplace", "fato_inicio": "devolucao.aberta", "fato_fim": "plataforma.reembolsou", "regra_prazo_codigo": null, "fecha_por": "sistema", "o_que_falta": "Data de reembolso no relat\\u00f3rio da plataforma"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_passo t WHERE t."processo_id" IS NOT DISTINCT FROM s."processo_id" AND t."canal" IS NOT DISTINCT FROM s."canal" AND t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_passo ("id", "processo_id", "ordem", "nome", "descricao", "atribuicao_id", "condicional", "ativo", "criado_por", "created_at", "updated_at", "quem_executa", "accountable_pessoa_id", "codigo", "area_id", "trecho", "canal", "fato_inicio", "fato_fim", "regra_prazo_codigo", "fecha_por", "o_que_falta")
SELECT s."id", s."processo_id", s."ordem", s."nome", s."descricao", s."atribuicao_id", s."condicional", s."ativo", s."criado_por", s."created_at", s."updated_at", s."quem_executa", s."accountable_pessoa_id", s."codigo", s."area_id", s."trecho", s."canal", s."fato_inicio", s."fato_fim", s."regra_prazo_codigo", s."fecha_por", s."o_que_falta" FROM jsonb_populate_record(NULL::public.processo_passo, E'{"id": "cc1e8ae6-de41-4d28-87c0-30b56640a23f", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "ordem": 955, "nome": "Aceitar ou recorrer na plataforma", "descricao": "Depois da confer\\u00eancia f\\u00edsica: se o pacote voltou certo, aceitar na plataforma; se faltou ou veio errado, recorrer dentro do prazo da plataforma.", "atribuicao_id": null, "condicional": false, "ativo": true, "criado_por": null, "created_at": "2026-12-06T05:19:48.510226-03:00", "updated_at": "2026-12-06T05:19:48.510226-03:00", "quem_executa": "time", "accountable_pessoa_id": null, "codigo": "aceitar_ou_recorrer", "area_id": "e4bfc549-e2c9-41c9-968e-43c14b94fc71", "trecho": "retornando", "canal": "marketplace", "fato_inicio": "devolucao.conferida", "fato_fim": "plataforma.aceito_ou_recurso", "regra_prazo_codigo": null, "fecha_por": "sistema", "o_que_falta": "Status de devolu\\u00e7\\u00e3o aceita, ou status de disputa/recurso, no relat\\u00f3rio da plataforma"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_passo t WHERE t."processo_id" IS NOT DISTINCT FROM s."processo_id" AND t."canal" IS NOT DISTINCT FROM s."canal" AND t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_passo ("id", "processo_id", "ordem", "nome", "descricao", "atribuicao_id", "condicional", "ativo", "criado_por", "created_at", "updated_at", "quem_executa", "accountable_pessoa_id", "codigo", "area_id", "trecho", "canal", "fato_inicio", "fato_fim", "regra_prazo_codigo", "fecha_por", "o_que_falta")
SELECT s."id", s."processo_id", s."ordem", s."nome", s."descricao", s."atribuicao_id", s."condicional", s."ativo", s."criado_por", s."created_at", s."updated_at", s."quem_executa", s."accountable_pessoa_id", s."codigo", s."area_id", s."trecho", s."canal", s."fato_inicio", s."fato_fim", s."regra_prazo_codigo", s."fecha_por", s."o_que_falta" FROM jsonb_populate_record(NULL::public.processo_passo, E'{"id": "1314c1c1-4e36-468a-985d-e0bc7c6724a9", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "ordem": 985, "nome": "Receber a indeniza\\u00e7\\u00e3o", "descricao": "S\\u00f3 quando houve recurso: acompanhar at\\u00e9 a plataforma pagar a indeniza\\u00e7\\u00e3o.", "atribuicao_id": null, "condicional": false, "ativo": true, "criado_por": null, "created_at": "2026-12-06T05:19:48.510226-03:00", "updated_at": "2026-12-06T05:19:48.510226-03:00", "quem_executa": "time", "accountable_pessoa_id": null, "codigo": "indenizacao", "area_id": "e4bfc549-e2c9-41c9-968e-43c14b94fc71", "trecho": "retornando", "canal": "marketplace", "fato_inicio": "plataforma.recurso_aberto", "fato_fim": "plataforma.indenizacao_paga", "regra_prazo_codigo": null, "fecha_por": "sistema", "o_que_falta": "Status e valor da indeniza\\u00e7\\u00e3o no relat\\u00f3rio da plataforma"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_passo t WHERE t."processo_id" IS NOT DISTINCT FROM s."processo_id" AND t."canal" IS NOT DISTINCT FROM s."canal" AND t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
INSERT INTO public.processo_passo ("id", "processo_id", "ordem", "nome", "descricao", "atribuicao_id", "condicional", "ativo", "criado_por", "created_at", "updated_at", "quem_executa", "accountable_pessoa_id", "codigo", "area_id", "trecho", "canal", "fato_inicio", "fato_fim", "regra_prazo_codigo", "fecha_por", "o_que_falta")
SELECT s."id", s."processo_id", s."ordem", s."nome", s."descricao", s."atribuicao_id", s."condicional", s."ativo", s."criado_por", s."created_at", s."updated_at", s."quem_executa", s."accountable_pessoa_id", s."codigo", s."area_id", s."trecho", s."canal", s."fato_inicio", s."fato_fim", s."regra_prazo_codigo", s."fecha_por", s."o_que_falta" FROM jsonb_populate_record(NULL::public.processo_passo, E'{"id": "0b6db4b8-32b4-4d25-a387-1b9e1905108c", "processo_id": "153e3794-b065-48fc-9623-a17c71aab27e", "ordem": 905, "nome": "Subir os relat\\u00f3rios do TikTok", "descricao": "Sem API: enquanto houver devolu\\u00e7\\u00e3o de marketplace aberta, o sistema lembra de exportar e subir os relat\\u00f3rios do Seller Center (regra TIK-LEMBRETE-ARQUIVO).", "atribuicao_id": null, "condicional": false, "ativo": true, "criado_por": null, "created_at": "2026-12-06T06:11:23.856335-03:00", "updated_at": "2026-12-06T06:11:23.856335-03:00", "quem_executa": "time", "accountable_pessoa_id": null, "codigo": "lembrete_arquivo_tiktok", "area_id": "aab9d00d-03e1-46bc-ac6c-509e4a168535", "trecho": "retornando", "canal": "marketplace", "fato_inicio": "tiktok.sem_arquivo_recente", "fato_fim": "tiktok.arquivo_importado", "regra_prazo_codigo": "TIK-LEMBRETE-ARQUIVO", "fecha_por": "sistema", "o_que_falta": "Um arquivo do Seller Center importado"}'::jsonb) s
WHERE NOT EXISTS (SELECT 1 FROM public.processo_passo t WHERE t."processo_id" IS NOT DISTINCT FROM s."processo_id" AND t."canal" IS NOT DISTINCT FROM s."canal" AND t."codigo" IS NOT DISTINCT FROM s."codigo")
ON CONFLICT DO NOTHING;
