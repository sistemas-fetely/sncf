SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_b2c_corrigir_endereco_xpm(p_pedido_id uuid, p_endereco jsonb, p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_antigo jsonb; v_novo jsonb; v_payload jsonb; v_bloqueios text; v_n integer := 0;
BEGIN
  IF NOT coalesce(public.usuario_tem_acao('acao.reprocessar_fila_b2c'), false) THEN
    RAISE EXCEPTION 'Sem permissão (acao.reprocessar_fila_b2c)' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(coalesce(p_motivo, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Motivo é obrigatório';
  END IF;
  IF p_endereco IS NULL OR jsonb_typeof(p_endereco) <> 'object' THEN
    RAISE EXCEPTION 'Endereço deve ser um objeto';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_endereco) k WHERE k NOT IN ('logradouro','numero','complemento','bairro','cep','cidade','uf')) THEN
    RAISE EXCEPTION 'Endereço aceita somente logradouro, numero, complemento, bairro, cep, cidade e uf';
  END IF;
  SELECT endereco_entrega INTO v_antigo FROM public.pedidos WHERE id = p_pedido_id AND canal = 'B2C' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido B2C não encontrado'; END IF;
  IF p_endereco ? 'cep' THEN
    p_endereco := jsonb_set(p_endereco, '{cep}', to_jsonb(regexp_replace(coalesce(p_endereco->>'cep',''), '[^0-9]', '', 'g')));
  END IF;
  v_novo := coalesce(v_antigo, '{}'::jsonb) || p_endereco;
  UPDATE public.pedidos SET endereco_entrega = v_novo WHERE id = p_pedido_id;
  v_payload := public.fn_xpm_payload_expedicao(p_pedido_id);
  IF jsonb_array_length(coalesce(v_payload->'bloqueios', '[]'::jsonb)) > 0 THEN
    SELECT string_agg(b, ' · ') INTO v_bloqueios FROM jsonb_array_elements_text(v_payload->'bloqueios') b;
    RAISE EXCEPTION 'Ainda trava na XPM: %', v_bloqueios;
  END IF;
  INSERT INTO public.pedido_eventos(pedido_id, tipo_evento, descricao, metadata, operador_id, automatico)
  VALUES(p_pedido_id, 'endereco_corrigido_xpm', p_motivo,
    jsonb_build_object('de', v_antigo, 'para', v_novo, 'avisos', coalesce(v_payload->'avisos','[]'::jsonb)), auth.uid(), false);
  UPDATE public.xpm_pedido_fila_b2c SET status = 'pendente', tentativas = 0,
    ultimo_erro = coalesce(ultimo_erro,'') || ' [endereço corrigido ' || to_char(now(),'DD/MM HH24:MI') || ' por ' || auth.uid()::text || ': ' || p_motivo || ']'
  WHERE pedido_id = p_pedido_id AND status = 'erro';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok',true,'fila_devolvida',v_n,'avisos',coalesce(v_payload->'avisos','[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.fn_b2c_corrigir_endereco_xpm(uuid,jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_b2c_corrigir_endereco_xpm(uuid,jsonb,text) TO authenticated;
DO $$
DECLARE v_sql text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='vw_gestao_b2c_pedido' AND column_name='end_logradouro') THEN
    v_sql := pg_get_viewdef('public.vw_gestao_b2c_pedido'::regclass,true);
    IF strpos(v_sql, 'p.id AS p_id,') = 0 OR strpos(v_sql, 'b.rastreio_dias_sem_evento') = 0 THEN
      RAISE EXCEPTION 'Estrutura da view B2C mudou; endereço não acrescentado';
    END IF;
    v_sql := replace(v_sql, 'p.id AS p_id,', 'p.endereco_entrega AS p_endereco_entrega, p.id AS p_id,');
    v_sql := replace(v_sql, 'b.rastreio_dias_sem_evento', 'b.rastreio_dias_sem_evento, b.p_endereco_entrega->>''logradouro'' AS end_logradouro, b.p_endereco_entrega->>''numero'' AS end_numero, b.p_endereco_entrega->>''complemento'' AS end_complemento, b.p_endereco_entrega->>''bairro'' AS end_bairro, b.p_endereco_entrega->>''cep'' AS end_cep, b.p_endereco_entrega->>''cidade'' AS end_cidade, b.p_endereco_entrega->>''uf'' AS end_uf');
    EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_b2c_pedido AS ' || v_sql;
  END IF;
END $$;
INSERT INTO public.acao_superficie(rota,arquivo,rotulo,dispara,guarda_atual,risco,permissao_id,origem,observacao)
SELECT '/vendas/shopify','src/pages/vendas/ShopifyB2c.tsx','Corrigir endereço e reenviar à XPM','rpc fn_b2c_corrigir_endereco_xpm',pc.slug,'MEDIO',pc.id,'corrigir-endereco-xpm-2026-12-01','Correção só no pedido; payload XPM valida na mesma transação.'
FROM public.permissoes_catalogo pc WHERE pc.slug='acao.reprocessar_fila_b2c'
AND NOT EXISTS(SELECT 1 FROM public.acao_superficie a WHERE a.dispara='rpc fn_b2c_corrigir_endereco_xpm');