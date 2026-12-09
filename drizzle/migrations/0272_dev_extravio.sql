-- DEV-EXTRAVIO (09/12/2026, Flávio): mercadoria perdida nos Correios antes de voltar ao CD.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.devolucao
  ADD COLUMN IF NOT EXISTS extravio_em timestamptz,
  ADD COLUMN IF NOT EXISTS extravio_por uuid,
  ADD COLUMN IF NOT EXISTS extravio_motivo text,
  ADD COLUMN IF NOT EXISTS nf_perda_status text,
  ADD COLUMN IF NOT EXISTS nf_perda_bling_id bigint,
  ADD COLUMN IF NOT EXISTS nf_perda_numero text,
  ADD COLUMN IF NOT EXISTS nf_perda_erro text,
  ADD COLUMN IF NOT EXISTS nf_perda_atualizado_em timestamptz;
COMMENT ON COLUMN public.devolucao.nf_perda_status IS 'DEV-EXTRAVIO: pendente → gerando → rascunho → enviada → autorizada (erro em nf_perda_erro, para conferência humana)';

CREATE OR REPLACE FUNCTION public.declarar_extravio_devolucao(p_devolucao_id uuid, p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d record; v_uid uuid := auth.uid(); v_nome text; v_proc uuid;
BEGIN
  IF NOT public.fn_eh_admin_devolucao(v_uid) THEN RAISE EXCEPTION 'Só administrador de devoluções pode declarar extravio.'; END IF;
  SELECT * INTO d FROM public.devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução % está %: não dá para declarar extravio.', d.numero, d.status; END IF;
  IF d.recebido_em IS NOT NULL THEN RAISE EXCEPTION 'Devolução % já foi recebida no CD: não houve extravio.', d.numero; END IF;
  IF coalesce(d.fiscal_acao,'') <> 'nf_devolucao' THEN RAISE EXCEPTION 'Extravio só vale para devolução com NF de devolução (esta é %).', coalesce(d.fiscal_acao,'sem ação fiscal'); END IF;
  IF coalesce(public.fn_devolucao_nf_emitente(d.id),'') <> 'fetely' THEN RAISE EXCEPTION 'Extravio só vale quando a Fetely emite a NF de devolução.'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 10 THEN RAISE EXCEPTION 'Descreva o motivo do extravio (mínimo 10 caracteres).'; END IF;
  IF d.extravio_em IS NOT NULL THEN RAISE EXCEPTION 'Extravio já declarado em %.', to_char(d.extravio_em AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI'); END IF;

  -- Sem movimentacao_estoque: a peça saiu na venda e não volta.
  UPDATE public.devolucao SET extravio_em = now(), extravio_por = v_uid, extravio_motivo = btrim(p_motivo),
         sem_retorno_fisico = true, nf_perda_status = 'pendente', nf_perda_erro = NULL, nf_perda_atualizado_em = now()
   WHERE id = d.id;

  SELECT id INTO v_proc FROM public.processos WHERE codigo = 'F-POP-006';
  SELECT full_name INTO v_nome FROM public.profiles WHERE user_id = v_uid LIMIT 1;
  IF v_proc IS NOT NULL THEN
    INSERT INTO public.processo_caso_andamento(processo_id, caso_tipo, caso_id, caso_ref, pedido_id, devolucao_id, autor_user_id, autor_nome, texto)
    VALUES (v_proc, 'devolucao', d.id, d.numero, d.pedido_id, d.id, v_uid, coalesce(v_nome,'Usuário'),
            'Extravio declarado por ' || coalesce(v_nome,'Usuário') || ' — ' || btrim(p_motivo));
  END IF;
  RETURN jsonb_build_object('ok', true, 'numero', d.numero, 'nf_dev_status', d.nf_dev_status);
END $$;
REVOKE ALL ON FUNCTION public.declarar_extravio_devolucao(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.declarar_extravio_devolucao(uuid, text) TO authenticated, service_role;

-- Dados da NF de baixa por perda (CFOP 5.927): mesmo estabelecimento da NF da venda, itens a custo, origem do cadastro.
CREATE OR REPLACE FUNCTION public.fn_devolucao_dados_nf_perda(p_devolucao_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d record; v_nf record; v_cd record; v_nat record; v_natureza bigint; v_loja bigint; v_itens jsonb; v_falta text;
BEGIN
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.extravio_em IS NULL THEN RAISE EXCEPTION 'Devolução % sem extravio declarado.', d.numero; END IF;
  SELECT id, numero, emitente_cnpj, raw INTO v_nf FROM nfs_emitidas WHERE id = d.nf_original_id;
  IF v_nf.id IS NULL THEN RAISE EXCEPTION 'Devolução % sem NF original vinculada.', d.numero; END IF;
  SELECT * INTO v_cd FROM centro_distribuicao cd
   WHERE regexp_replace(coalesce(cd.cnpj_emitente,''),'\D','','g') = regexp_replace(coalesce(v_nf.emitente_cnpj,''),'\D','','g')
     AND coalesce(cd.cnpj_emitente,'') <> '' ORDER BY cd.codigo LIMIT 1;
  IF v_cd.id IS NULL THEN RAISE EXCEPTION 'NF de origem % sem estabelecimento emitente conhecido.', v_nf.numero; END IF;
  SELECT * INTO v_nat FROM naturezas_operacao WHERE codigo = 'baixa_consumo_interno' AND ativo;
  IF v_nat.id IS NULL THEN RAISE EXCEPTION 'Natureza baixa_consumo_interno não cadastrada ou inativa.'; END IF;
  SELECT ncd.bling_natureza_id INTO v_natureza FROM naturezas_operacao_cd ncd
   WHERE ncd.natureza_operacao_id = v_nat.id AND ncd.centro_codigo = v_cd.codigo LIMIT 1;
  IF v_natureza IS NULL THEN
    -- A natureza base de baixa é a de SP; nunca usar para outro estado.
    IF coalesce(v_cd.uf,'') <> 'SP' THEN RAISE EXCEPTION 'Natureza de baixa por perda de % não cadastrada.', coalesce(v_cd.uf, v_cd.codigo); END IF;
    v_natureza := v_nat.bling_natureza_id;
  END IF;
  IF v_natureza IS NULL THEN RAISE EXCEPTION 'Natureza de baixa por perda sem natureza do Bling.'; END IF;
  v_loja := coalesce(nullif(v_nf.raw->'loja'->>'id','')::bigint, v_cd.loja_bling_id);
  IF v_loja IS NULL THEN RAISE EXCEPTION 'NF de origem % sem loja do Bling — não dá para garantir o estabelecimento emitente.', v_nf.numero; END IF;
  IF coalesce(v_nat.precificacao,'') <> 'a_custo' THEN RAISE EXCEPTION 'Natureza de baixa não está precificada a custo.'; END IF;

  SELECT string_agg(di.sku, ', ') INTO v_falta FROM devolucao_item di LEFT JOIN sncf_produtos s ON s.sku = di.sku
   WHERE di.devolucao_id = d.id AND (s.sku IS NULL OR nullif(btrim(s.origem_fisc),'') IS NULL);
  IF v_falta IS NOT NULL THEN RAISE EXCEPTION 'Sem origem fiscal no cadastro para: %. Nada gerado.', v_falta; END IF;
  SELECT string_agg(di.sku, ', ') INTO v_falta FROM devolucao_item di JOIN sncf_produtos s ON s.sku = di.sku
   WHERE di.devolucao_id = d.id AND coalesce(s.preco_custo,0) <= 0;
  IF v_falta IS NOT NULL THEN RAISE EXCEPTION 'Sem custo no cadastro para: %. Nada gerado.', v_falta; END IF;

  SELECT jsonb_agg(jsonb_build_object('sku', public.fn_produto_codigo_externo(di.sku), 'descricao', coalesce(s.nome_completo, s.nome_comercial, di.descricao),
           'quantidade', di.qtd_declarada, 'valor', round(s.preco_custo, 2), 'unidade', 'UN', 'ncm', s.ncm, 'origem', btrim(s.origem_fisc)::int) ORDER BY di.sku)
    INTO v_itens FROM devolucao_item di JOIN sncf_produtos s ON s.sku = di.sku WHERE di.devolucao_id = d.id AND di.qtd_declarada > 0;
  IF v_itens IS NULL THEN RAISE EXCEPTION 'Devolução % sem itens declarados.', d.numero; END IF;

  RETURN jsonb_build_object('devolucao_numero', d.numero, 'nf_origem_numero', v_nf.numero, 'centro', v_cd.codigo,
    'natureza_bling_id', v_natureza, 'loja_bling_id', v_loja,
    'destinatario', jsonb_build_object('nome', coalesce(v_cd.razao_remetente, v_cd.nome), 'numeroDocumento', regexp_replace(v_cd.cnpj_emitente,'\D','','g'), 'tipoPessoa', 'J'),
    'itens', v_itens,
    'valor', (SELECT round(sum((i->>'quantidade')::numeric * (i->>'valor')::numeric), 2) FROM jsonb_array_elements(v_itens) i),
    'motivo', d.extravio_motivo);
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_dados_nf_perda(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_dados_nf_perda(uuid) TO service_role;

-- Transições da NF de perda. 'gerando' e 'enviada' são reservas: só a partir do estado anterior (nunca repetir POST).
CREATE OR REPLACE FUNCTION public.fn_devolucao_nf_perda_registrar(p_devolucao_id uuid, p_status text, p_bling_id bigint DEFAULT NULL, p_numero text DEFAULT NULL, p_erro text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE d record;
BEGIN
  IF p_status NOT IN ('gerando','rascunho','enviada','autorizada','erro') THEN RAISE EXCEPTION 'status inválido %', p_status; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF NOT FOUND OR d.extravio_em IS NULL THEN RAISE EXCEPTION 'Devolução sem extravio declarado.'; END IF;
  IF p_status = 'gerando' AND d.nf_perda_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION 'NF de perda já % (Bling %) — não gerar de novo.', d.nf_perda_status, coalesce(d.nf_perda_numero, d.nf_perda_bling_id::text, '?'); END IF;
  IF p_status = 'gerando' AND coalesce(d.nf_dev_status,'') <> 'autorizada' THEN RAISE EXCEPTION 'NF de perda só sai depois da NF de devolução autorizada.'; END IF;
  IF p_status = 'enviada' AND d.nf_perda_status IS DISTINCT FROM 'rascunho' THEN RAISE EXCEPTION 'NF de perda não está em rascunho (%) — não transmitir de novo.', d.nf_perda_status; END IF;
  IF p_status = 'erro' THEN
    UPDATE devolucao SET nf_perda_erro = p_erro, nf_perda_atualizado_em = now() WHERE id = d.id;
  ELSE
    UPDATE devolucao SET nf_perda_status = p_status, nf_perda_bling_id = coalesce(p_bling_id, nf_perda_bling_id),
           nf_perda_numero = coalesce(p_numero, nf_perda_numero), nf_perda_erro = NULL, nf_perda_atualizado_em = now() WHERE id = d.id;
  END IF;
  IF p_status = 'autorizada' THEN RETURN public.fn_devolucao_avaliar_encerramento(d.id); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.fn_devolucao_nf_perda_registrar(uuid, text, bigint, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_nf_perda_registrar(uuid, text, bigint, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_devolucao_nf_perda_fila()
RETURNS TABLE(devolucao_id uuid, numero text, nf_perda_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT d.id, d.numero, d.nf_perda_status FROM devolucao d
   WHERE d.extravio_em IS NOT NULL AND d.status NOT IN ('encerrada','cancelada')
     AND d.nf_dev_status = 'autorizada' AND d.nf_perda_status IN ('pendente','rascunho','enviada') AND d.nf_perda_erro IS NULL
   ORDER BY d.extravio_em
$$;
REVOKE ALL ON FUNCTION public.fn_devolucao_nf_perda_fila() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_nf_perda_fila() TO service_role;

CREATE OR REPLACE FUNCTION public.fn_devolucao_avaliar_encerramento(p_devolucao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_status text; v_pend text[]; v_desfecho text; v_haver_id uuid; v_haver jsonb;
BEGIN
  SELECT status, desfecho, haver_id INTO v_status, v_desfecho, v_haver_id FROM public.devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('encerrou', false, 'motivo', 'nao_encontrada'); END IF;
  IF v_status IN ('encerrada','cancelada') THEN
    RETURN jsonb_build_object('encerrou', false, 'status', v_status, 'pendencias', '[]'::jsonb);
  END IF;

  -- REFATURAR (27/10/2026): correcao fiscal so encerra quando a NF substituta chega (fn_trg_nf_refaturar_substitui).
  IF EXISTS (SELECT 1 FROM public.devolucao WHERE id = p_devolucao_id AND finalidade = 'refaturar' AND nf_substituta_id IS NULL) THEN
    RETURN jsonb_build_object('encerrou', false, 'status', v_status, 'pendencias', jsonb_build_array('Refaturamento: aguardando a NF substituta'));
  END IF;

  -- HAVER-NASCE-DA-CONFERÊNCIA (27/10/2026): desfecho haver + conferência completa → crédito.
  -- Falha não desfaz quem chamou (ex.: conferência); volta no resultado e a etapa Ressarcida segue pendente.
  IF v_desfecho = 'haver' AND v_haver_id IS NULL THEN
    BEGIN
      v_haver := public.fn_devolucao_gerar_haver(p_devolucao_id);
    EXCEPTION WHEN OTHERS THEN
      v_haver := jsonb_build_object('ok', false, 'erro', SQLERRM);
    END;
  END IF;

  -- DEV-EXTRAVIO (09/12/2026): extravio só encerra com a NF de devolução E a NF de baixa por perda autorizadas.
  IF EXISTS (SELECT 1 FROM public.devolucao WHERE id = p_devolucao_id AND extravio_em IS NOT NULL
               AND NOT (coalesce(nf_dev_status,'') = 'autorizada' AND coalesce(nf_perda_status,'') = 'autorizada')) THEN
    RETURN jsonb_build_object('encerrou', false, 'status', v_status, 'pendencias', jsonb_build_array('Extravio: aguardando NF de devolução e NF de baixa por perda autorizadas'), 'haver', v_haver);
  END IF;

  SELECT pendencias_encerramento INTO v_pend FROM public.vw_devolucao_funil WHERE id = p_devolucao_id;

  IF coalesce(array_length(v_pend,1),0) = 0 THEN
    UPDATE public.devolucao SET status='encerrada', encerrado_em=now(), encerrado_por=auth.uid()
     WHERE id = p_devolucao_id;
    RETURN jsonb_build_object('encerrou', true, 'status', 'encerrada', 'pendencias', '[]'::jsonb, 'haver', v_haver);
  END IF;
  RETURN jsonb_build_object('encerrou', false, 'status', v_status, 'pendencias', to_jsonb(v_pend), 'haver', v_haver);
END $function$;

-- DEV-EXTRAVIO: extravio liga a transmissão da NF de devolução (a venda já foi desfeita), sem mexer na chave por CD.
CREATE OR REPLACE FUNCTION public.fn_devolucao_nf_auto(p_devolucao_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with d as (select dv.* from devolucao dv where dv.id = p_devolucao_id),
  c as (select (select cd.codigo from centro_distribuicao cd join nfs_emitidas ne on ne.id = d.nf_original_id
                 where regexp_replace(coalesce(cd.cnpj_emitente,''),'\D','','g') = regexp_replace(coalesce(ne.emitente_cnpj,''),'\D','','g')
                   and coalesce(cd.cnpj_emitente,'') <> '' order by cd.codigo limit 1) centro,
               coalesce((select upper(p.canal) from pedidos p where p.id = d.pedido_id and upper(p.canal) in ('B2B','B2C')),
                        case when d.canal = 'b2b' then 'B2B' else 'B2C' end) canal,
               d.fiscal_acao, d.extravio_em is not null extravio
        from d)
  select jsonb_build_object('ligado', coalesce(c.fiscal_acao = 'nf_devolucao' and (t.transmite_automatico or c.extravio), false),
                            'canal', c.canal, 'centro', c.centro)
  from c left join natureza_cd_transmissao_auto t on t.canal = c.canal and t.centro_codigo = c.centro and t.natureza_codigo = 'devolucao'
$function$;
