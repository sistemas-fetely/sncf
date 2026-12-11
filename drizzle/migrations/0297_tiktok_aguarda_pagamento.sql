SET LOCAL lock_timeout = '3s';
-- TIKTOK-AGUARDA-PAGAMENTO (10/12/2026, Flávio): TikTok entrega o pedido ao Bling antes do Pix, sem endereço.
-- Sem endereço o TIK nasce aguardando pagamento (fora da fila da Eva e do "a faturar") e é solto
-- quando o endereço chega (Bling ou espelho Shopify pago). Cancelado no Bling enquanto aguarda → cancela.

INSERT INTO public.pedido_estagio (codigo, rotulo, ordem, area, eh_final, ativo, observacao, eh_desvio, trava_regressao)
VALUES ('aguardando_pagamento_marketplace', 'Aguardando pagamento no marketplace', 42, 'nenhuma', false, true,
        'TIKTOK-AGUARDA-PAGAMENTO 10/12/2026: TIK chegou ao Bling sem endereço (Pix pendente). Não emitir NF.', false, false)
ON CONFLICT (codigo) DO NOTHING;
INSERT INTO public.pedido_estagio_canal (canal, estagio_codigo, rotulo, ordem, area, proxima_acao, sla_horas, visivel_no_pipeline, ativo, observacao)
VALUES ('B2C', 'aguardando_pagamento_marketplace', 'Aguardando pagamento no TikTok', 15, 'nenhuma',
        'Aguardar pagamento — não emitir NF', NULL, true, true,
        'TIKTOK-AGUARDA-PAGAMENTO: solto para "No Bling — a faturar" quando o endereço chega (Bling ou espelho Shopify).');

-- Endereço de entrega vazio = sem CEP, logradouro, cidade e UF (o "S/N" do número não conta).
CREATE OR REPLACE FUNCTION public.fn_marketplace_endereco_vazio(p_end jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(btrim(p_end->>'cep'),'') = '' AND coalesce(btrim(p_end->>'logradouro'),'') = ''
     AND coalesce(btrim(p_end->>'cidade'),'') = '' AND coalesce(btrim(p_end->>'uf'),'') = ''
$$;

-- Endereço no formato de pedidos.endereco_entrega a partir da etiqueta do Bling.
CREATE OR REPLACE FUNCTION public.fn_marketplace_endereco_da_etiqueta(p_et jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'nome', nullif(p_et->>'nome',''), 'logradouro', nullif(p_et->>'endereco',''), 'numero', nullif(p_et->>'numero',''),
    'complemento', nullif(p_et->>'complemento',''), 'bairro', nullif(p_et->>'bairro',''),
    'cidade', nullif(p_et->>'municipio',''), 'uf', coalesce(public.fn_normalizar_uf(p_et->>'uf'), nullif(p_et->>'uf','')),
    'cep', nullif(p_et->>'cep','')))
$$;

DO $$
DECLARE d text; n int;
BEGIN
  d := pg_get_functiondef('public.fn_nascer_pedido_marketplace(jsonb,uuid,boolean)'::regprocedure);
  n := 0;
  IF strpos(d, 'v_pedido_id uuid; v_sit int; v_nf_tocadas int := 0; v_transp uuid;') = 0 THEN RAISE EXCEPTION 'âncora declare'; END IF;
  d := replace(d, 'v_pedido_id uuid; v_sit int; v_nf_tocadas int := 0; v_transp uuid;',
                  'v_pedido_id uuid; v_sit int; v_nf_tocadas int := 0; v_transp uuid; v_aguarda boolean := false;');
  IF strpos(d, '  UPDATE public.marketplace_sequencia SET proximo_numero') = 0 THEN RAISE EXCEPTION 'âncora sequencia'; END IF;
  d := replace(d, '  UPDATE public.marketplace_sequencia SET proximo_numero',
    '  -- TIKTOK-AGUARDA-PAGAMENTO: TIK sem endereço = Pix pendente; nasce aguardando, sem NF.
  v_aguarda := v_m.codigo = ''TIK'' AND public.fn_marketplace_endereco_vazio(public.fn_marketplace_endereco_da_etiqueta(v_et));
  UPDATE public.marketplace_sequencia SET proximo_numero');
  IF strpos(d, '''B2C'', ''pre_faturamento'', ''bling'', v_nome,') = 0 THEN RAISE EXCEPTION 'âncora insert'; END IF;
  d := replace(d, '''B2C'', ''pre_faturamento'', ''bling'', v_nome,',
    '''B2C'', CASE WHEN v_aguarda THEN ''aguardando_pagamento_marketplace'' ELSE ''pre_faturamento'' END, CASE WHEN v_aguarda THEN ''nenhuma'' ELSE ''bling'' END, v_nome,');
  IF strpos(d, 'format(''Pedido de marketplace (%s) lido do Bling. Aguardando NF (fiscal emite no Bling).'', v_m.nome),') = 0 THEN RAISE EXCEPTION 'âncora evento'; END IF;
  d := replace(d, 'format(''Pedido de marketplace (%s) lido do Bling. Aguardando NF (fiscal emite no Bling).'', v_m.nome),',
    'CASE WHEN v_aguarda THEN format(''Pedido de marketplace (%s) lido do Bling sem endereço: aguardando pagamento no TikTok — não emitir NF.'', v_m.nome)
         ELSE format(''Pedido de marketplace (%s) lido do Bling. Aguardando NF (fiscal emite no Bling).'', v_m.nome) END,');
  d := replace(d, '''situacao_bling'', p_raw->''situacao'', ''cd'', v_m.centro_codigo,',
                  '''situacao_bling'', p_raw->''situacao'', ''aguardando_pagamento'', v_aguarda, ''cd'', v_m.centro_codigo,');
  EXECUTE d;
END $$;

-- Re-leitura (sync a cada ciclo): cancela, solta pelo Bling, ou solta pelo espelho Shopify pago.
CREATE OR REPLACE FUNCTION public.fn_marketplace_tik_aguardando_reler(p_pedido_id uuid, p_raw jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_p record; v_end jsonb; v_fonte text; v_destino text; v_numero_loja text; v_sp record;
BEGIN
  SELECT p.id, p.estagio, p.nf_numero, p.endereco_entrega, f.numero_loja, f.marketplace_codigo
    INTO v_p FROM pedidos p JOIN bling_pedido_fila_mkt f ON f.pedido_id = p.id
   WHERE p.id = p_pedido_id FOR UPDATE OF p;
  IF NOT FOUND THEN RETURN jsonb_build_object('acao','nao_encontrado'); END IF;
  IF v_p.estagio <> 'aguardando_pagamento_marketplace' THEN RETURN jsonb_build_object('acao','fora_do_estado','estagio',v_p.estagio); END IF;

  IF nullif(p_raw->'situacao'->>'id','')::int = 12 THEN
    PERFORM public.cancelar_pedido(p_pedido_id, 'Cancelado no TikTok (Bling) antes do pagamento', v_p.nf_numero IS NOT NULL);
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (p_pedido_id, 'anotacao', 'Cancelado no Bling enquanto aguardava pagamento no TikTok.',
            jsonb_build_object('acao','tik_cancelado_aguardando_pagamento','situacao_bling',p_raw->'situacao'), true, 'sistema', 'fn_marketplace_tik_aguardando_reler');
    RETURN jsonb_build_object('acao','cancelado');
  END IF;

  v_end := public.fn_marketplace_endereco_da_etiqueta(coalesce(p_raw->'transporte'->'etiqueta','{}'::jsonb));
  v_fonte := 'bling';
  IF public.fn_marketplace_endereco_vazio(v_end) THEN
    v_numero_loja := coalesce(nullif(p_raw->>'numeroLoja',''), v_p.numero_loja);
    SELECT sp.shipping_address AS a, sp.shipping_zip AS zip INTO v_sp FROM shopify_pedidos sp
     WHERE v_numero_loja IS NOT NULL AND public.fn_shopify_pedido_tiktok_order_id(sp.tags) = v_numero_loja
       AND sp.financial_status = 'paid' AND coalesce(btrim(sp.shipping_zip),'') <> ''
     ORDER BY sp.created_at DESC LIMIT 1;
    IF NOT FOUND THEN RETURN jsonb_build_object('acao','segue_aguardando'); END IF;
    v_end := jsonb_strip_nulls(jsonb_build_object(
      'nome', nullif(v_sp.a->>'name',''), 'logradouro', nullif(v_sp.a->>'address1',''), 'complemento', nullif(v_sp.a->>'address2',''),
      'cidade', nullif(v_sp.a->>'city',''), 'uf', coalesce(public.fn_normalizar_uf(v_sp.a->>'province_code'), nullif(v_sp.a->>'province_code','')),
      'cep', nullif(regexp_replace(coalesce(v_sp.zip,''),'\D','','g'),'')));
    v_fonte := 'shopify_espelho';
  END IF;

  v_destino := CASE WHEN v_p.nf_numero IS NOT NULL THEN 'faturado' ELSE 'pre_faturamento' END;
  UPDATE pedidos SET endereco_entrega = coalesce(endereco_entrega,'{}'::jsonb) || v_end,
         estagio = v_destino, area_atual = 'bling'
   WHERE id = p_pedido_id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'anotacao', 'aguardando_pagamento_marketplace', v_destino,
          format('Pagamento confirmado no TikTok: endereço recebido pelo %s; pedido liberado.', CASE v_fonte WHEN 'bling' THEN 'Bling' ELSE 'espelho Shopify' END),
          jsonb_build_object('acao','tik_pagamento_liberado','fonte_endereco',v_fonte,'endereco',v_end), true, 'sistema', 'fn_marketplace_tik_aguardando_reler');
  RETURN jsonb_build_object('acao','liberado','fonte_endereco',v_fonte,'estagio',v_destino);
END $$;
REVOKE ALL ON FUNCTION public.fn_marketplace_tik_aguardando_reler(uuid, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_marketplace_tik_aguardando_reler(uuid, jsonb) TO service_role;

-- Guarda: NF emitida para TIK ainda sem endereço/aguardando → alerta (não bloqueia).
DO $$
DECLARE d text; a text := $a$WHEN ((e.estagio = 'pre_faturamento'::text) AND ((now() - e.recebido_em) > '24:00:00'::interval)) THEN 'Sem NF há mais de 24 h'::text$a$;
BEGIN
  d := pg_get_viewdef('public.vw_gestao_marketplace'::regclass);
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora alerta da vw_gestao_marketplace'; END IF;
  d := replace(d, a, $n$WHEN ((e.nf_numero IS NOT NULL) AND ((e.estagio_pedido = 'aguardando_pagamento_marketplace'::text) OR ((e.marketplace_codigo = 'TIK'::text) AND (COALESCE(e.cidade, ''::text) = ''::text) AND (COALESCE(e.uf, ''::text) = ''::text)))) THEN 'NF emitida antes do pagamento — conferir'::text
            $n$ || a);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_marketplace WITH (security_invoker = true) AS ' || d;
END $$;