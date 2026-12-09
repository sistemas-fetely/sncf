SET LOCAL lock_timeout = '3s';

-- 09/12/2026 VD-CLONAR-PEDIDO (decisao Flavio): clonar pedido B2C como nova Venda Direta + trocar cobrado <-> bonificacao depois de criado.
-- Evento do clone usa o tipo ja existente 'pedido_clonado' nos dois lados (metadata.papel = origem|clone):
-- trocar o CHECK de pedido_eventos esbarrou em lock_timeout (DDL-SEM-FILA).

-- 2) Janela: pedido sem cobranca (bonificacao) pode trocar o meio.
UPDATE public.vd_edicao_campo SET permitido = true WHERE campo = 'meio_pagamento' AND situacao_pagamento = 'sem_cobranca';

-- 3) criar_pedido_venda_direta ganha p_pedido_origem_id (troca cirurgica; resto intocado).
DO $mig$
DECLARE d text; a text; b text; c text;
BEGIN
  d := pg_get_functiondef('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date)'::regprocedure);
  a := 'p_data_expectativa_cliente date DEFAULT NULL::date)';
  b := '  IF coalesce(p_usar_haver,false) AND p_haver_id IS NOT NULL THEN';
  c := '  RETURNING id INTO v_pedido;' || E'\n';
  IF strpos(d, a) = 0 OR strpos(d, b) = 0 OR strpos(d, c) = 0 OR strpos(d, E'DECLARE\n') = 0 THEN
    RAISE EXCEPTION 'Trechos de criar_pedido_venda_direta nao encontrados.'; END IF;
  d := replace(d, a, 'p_data_expectativa_cliente date DEFAULT NULL::date, p_pedido_origem_id uuid DEFAULT NULL::uuid)');
  d := replace(d, E'DECLARE\n', E'DECLARE\n  v_origem record; -- 09/12/2026 VD-CLONAR-PEDIDO\n');
  d := replace(d, b, '  -- 09/12/2026 VD-CLONAR-PEDIDO: p_pedido_origem_id = pedido clonado (qualquer estagio).' || E'\n' ||
    '  IF p_pedido_origem_id IS NOT NULL THEN' || E'\n' ||
    '    SELECT id, id_externo INTO v_origem FROM pedidos WHERE id = p_pedido_origem_id;' || E'\n' ||
    '    IF v_origem.id IS NULL THEN RAISE EXCEPTION ''Pedido de origem do clone nao encontrado.'' USING ERRCODE=''22023''; END IF;' || E'\n' ||
    '  END IF;' || E'\n' || b);
  d := replace(d, c, c ||
    '  IF p_pedido_origem_id IS NOT NULL THEN' || E'\n' ||
    '    IF v_origem.id = v_pedido THEN RAISE EXCEPTION ''Pedido nao pode ser clone de si mesmo.'' USING ERRCODE=''22023''; END IF;' || E'\n' ||
    '    UPDATE pedidos SET pedido_origem_id = v_origem.id WHERE id = v_pedido;' || E'\n' ||
    '    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)' || E'\n' ||
    '    VALUES (v_origem.id, ''pedido_clonado'', ''Clonado como '' || v_idext, jsonb_build_object(''papel'', ''origem'', ''clone_id'', v_pedido, ''clone_id_externo'', v_idext), false, v_uid, ''humano'', ''pedido''),' || E'\n' ||
    '           (v_pedido, ''pedido_clonado'', ''Clonado de '' || coalesce(v_origem.id_externo, v_origem.id::text), jsonb_build_object(''papel'', ''clone'', ''pedido_origem_id'', v_origem.id, ''pedido_origem_id_externo'', v_origem.id_externo), false, v_uid, ''humano'', ''pedido'');' || E'\n' ||
    '  END IF;' || E'\n');
  DROP FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date);
  EXECUTE d;
END $mig$;
REVOKE ALL ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid) TO authenticated, service_role;

-- 4) vd_trocar_meio_pagamento aceita bonificacao (ida e volta).
DROP FUNCTION public.vd_trocar_meio_pagamento(uuid, text, text);
CREATE FUNCTION public.vd_trocar_meio_pagamento(p_pedido_id uuid, p_meio text, p_motivo text, p_bonificacao jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- 09/12/2026 VD-CLONAR-PEDIDO (parte B): aceita 'bonificacao' (p_bonificacao {autorizado_por, motivo de motivos_concessao, observacao})
--   e a volta bonificacao -> pix/pix_safra/cartao/cartao_maquininha. Mesma janela (fn_vd_permissoes_edicao, campo meio_pagamento).
--   Cobrado -> bonificacao: preco pela fn_vd_preco_sem_cobranca (varejo atual), portao/link mortos (safrapay-link-sync cancela no Safra),
--     natureza/regra bonificacao, volta a 'recebido' e segue o caminho da criacao (conceder_bonificacao + rotear_pedido).
--   Bonificacao -> cobrado: itens a varejo e frete pela fn_vd_calcular (entrega gravada no pedido), descida Bling/XPM desfeita,
--     concessao apagada, volta a aguardando_pagamento e vd_remontar_pagamento monta o portao novo.
-- 13/11/2026 PIX-SAFRA-LINK: aceita pix_safra (forma pix, link Safrapay); precisa_novo_link_pix no retorno.
-- 25/10/2026 CARTAO-MAQUININHA: aceita cartao_maquininha; compara pelo codigo da regra; cartao<->maquininha nao remonta (mesmo portao).
-- PEDIDOS SITE SP · TROCAR MEIO (03/10/2026, decisao Flavio: vendedor troca livremente entre PIX e cartao a vista).
DECLARE v_uid uuid := auth.uid(); v record; v_meio text := lower(btrim(coalesce(p_meio,''))); v_slug text; v_alt jsonb; v_rem jsonb; v_atual text; v_portao uuid; v_perm jsonb;
  v_regra_atual text; v_bonif_aut text; v_bonif_motivo text; v_bonif_obs text; v_regra uuid; v_natureza uuid; v_calc jsonb; v_itens jsonb; v_n int;
  v_cli jsonb; v_entrega jsonb; v_end jsonb; v_fila_ant jsonb; v_rot jsonb; v_conc jsonb; v_obs text; v_estagio_ant text;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT public.tem_permissao('tela.venda_direta_gestao', v_uid) THEN
    RAISE EXCEPTION 'Sem permissao para trocar o meio de pagamento.' USING ERRCODE = '42501';
  END IF;
  IF v_meio NOT IN ('pix','pix_safra','cartao','cartao_maquininha','bonificacao') THEN RAISE EXCEPTION 'Meio deve ser pix, pix_safra, cartao, cartao_maquininha ou bonificacao.' USING ERRCODE = '22023'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da troca.' USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.id_externo, p.estagio, p.origem, p.cancelado_em, p.forma_solicitada, p.parceiro_id, p.valor_liquido, p.endereco_entrega,
         p.observacao_pedido, p.origem_centro_id, p.itens_json
    INTO v FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Trocar meio aqui so vale para Pedidos Site SP.'; END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo; END IF;
  -- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: mesma janela da edicao.
  v_perm := public.fn_vd_permissoes_edicao(v.id);
  PERFORM public.fn_vd_exigir_campo_editavel(v_perm, 'meio_pagamento');
  IF EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL) THEN
    RAISE EXCEPTION 'Pedido % ja tem pagamento registrado — trocar o meio exige estorno.', v.id_externo;
  END IF;
  SELECT r.codigo INTO v_regra_atual FROM pedidos p JOIN regras_pagamento_pedido r ON r.id = p.regra_pagamento_id WHERE p.id = v.id;
  IF v_regra_atual = 'conta_corrente_socio' THEN
    RAISE EXCEPTION 'Pedido % e conta corrente socio — o meio nao troca por aqui.', v.id_externo USING ERRCODE = '22023'; END IF;
  v_atual := public.fn_vd_meio_atual(v.id);
  IF v_atual = v_meio THEN
    RAISE EXCEPTION 'Pedido % ja e %.', v.id_externo, v_meio USING ERRCODE = '22023';
  END IF;

  -- ===== COBRADO -> BONIFICACAO =====
  IF v_meio = 'bonificacao' THEN
    v_bonif_aut := nullif(btrim(coalesce(p_bonificacao->>'autorizado_por','')),'');
    v_bonif_motivo := nullif(btrim(coalesce(p_bonificacao->>'motivo','')),'');
    v_bonif_obs := nullif(btrim(coalesce(p_bonificacao->>'observacao','')),'');
    IF v_bonif_aut IS NULL THEN RAISE EXCEPTION 'BONIFICACAO-TEM-PADRINHO: informe quem autorizou a bonificacao.' USING ERRCODE='22023'; END IF;
    IF v_bonif_motivo IS NULL THEN RAISE EXCEPTION 'Informe o motivo da bonificacao.' USING ERRCODE='22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM motivos_concessao WHERE codigo = v_bonif_motivo AND ativo) THEN RAISE EXCEPTION 'Motivo de bonificacao invalido: %.', v_bonif_motivo USING ERRCODE='22023'; END IF;
    IF public.fn_vd_credito_aplicado(v.id) > 0 THEN
      RAISE EXCEPTION 'Pedido % tem credito do cliente aplicado — bonificacao nao usa credito. Cancele e refaca.', v.id_externo USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT 1 FROM vd_modo_centro_tipo t JOIN centro_distribuicao c ON c.tipo = t.centro_tipo
                WHERE c.id = v.origem_centro_id AND t.modo = lower(coalesce(v.endereco_entrega->>'modal',''))) THEN
      RAISE EXCEPTION 'Bonificacao nao disponivel no modo %.', v.endereco_entrega->>'modal' USING ERRCODE='22023'; END IF;
    SELECT id INTO v_regra FROM regras_pagamento_pedido WHERE codigo = 'bonificacao' AND ativo;
    IF v_regra IS NULL THEN RAISE EXCEPTION 'Regra de pagamento bonificacao inexistente ou inativa.'; END IF;
    SELECT id INTO v_natureza FROM naturezas_operacao WHERE codigo = 'bonificacao' AND ativo;
    IF v_natureza IS NULL THEN RAISE EXCEPTION 'Natureza bonificacao inexistente ou inativa.'; END IF;

    -- preco: varejo atual -> regra comum da bonificacao (mesma da criacao)
    SELECT jsonb_agg(e || jsonb_build_object('valor_unitario', s.preco_varejo) ORDER BY o), count(*)
      INTO v_itens, v_n
      FROM jsonb_array_elements(v.itens_json) WITH ORDINALITY t(e, o)
      JOIN sncf_produtos s ON s.sku = e->>'sku' AND s.ativo AND coalesce(s.preco_varejo,0) > 0;
    IF coalesce(v_n,0) <> jsonb_array_length(coalesce(v.itens_json,'[]'::jsonb)) OR v_n = 0 THEN
      RAISE EXCEPTION 'Pedido % tem item sem preco de varejo ativo — ajuste os itens antes de bonificar.', v.id_externo USING ERRCODE='22023'; END IF;
    v_calc := public.fn_vd_preco_sem_cobranca(
      jsonb_build_object('modo', lower(coalesce(v.endereco_entrega->>'modal','')), 'itens_json', v_itens, 'endereco_entrega', coalesce(v.endereco_entrega,'{}'::jsonb) - 'desconto',
                         'frete_tipo', (SELECT frete_tipo FROM pedidos WHERE id = v.id)),
      v_itens, 'bonificacao', jsonb_build_object('autorizado_por', v_bonif_aut, 'motivo', v_bonif_motivo, 'observacao', v_bonif_obs));

    -- pagamento morre: portao nao pago sai, link fica sem provisao (safrapay-link-sync cancela no Safra)
    DELETE FROM provisao_recebimento WHERE pedido_id = v.id AND eh_portao AND status = 'prevista' AND pago_em IS NULL;
    UPDATE provisao_recebimento SET status = 'cancelada' WHERE pedido_id = v.id AND eh_portao AND pago_em IS NULL AND coalesce(status,'') <> 'cancelada';
    UPDATE pedido_portao SET status = 'cancelado', updated_at = now() WHERE pedido_id = v.id AND status = 'provisorio';
    UPDATE pagamento_link SET erro = 'Meio trocado para bonificacao — link será cancelado no Safra' WHERE pedido_id = v.id AND status IN ('criando','aberto');

    v_obs := regexp_replace(coalesce(v.observacao_pedido,''), '(^| · )(Beneficio no frete|Desconto no pedido)[^·]*', '', 'g');
    v_estagio_ant := v.estagio;
    UPDATE pedidos SET regra_pagamento_id = v_regra, natureza_operacao_id = v_natureza, forma_solicitada = 'sem_pagamento', condicao_solicitada = 'Bonificação',
           valor_bruto = (v_calc->>'valor_itens')::numeric, valor_frete = 0, valor_liquido = (v_calc->>'valor_total')::numeric,
           frete_tipo = v_calc->>'frete_tipo', endereco_entrega = v_calc->'endereco_entrega', itens_json = v_calc->'itens_json', desconto_pct = NULL,
           observacao_pedido = nullif(concat_ws(' · ', nullif(btrim(v_obs, ' ·'),''), v_calc->>'obs_beneficio'), '')
     WHERE id = v.id;
    -- volta a Recebido e segue o caminho da criacao de um bonificado
    UPDATE pedidos SET estagio = 'recebido' WHERE id = v.id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
    VALUES (v.id, 'alterado', v_estagio_ant, 'recebido', 'Meio de pagamento trocado de ' || coalesce(v_atual,'—') || ' para bonificacao: ' || btrim(p_motivo),
            jsonb_build_object('de', v_atual, 'para', 'bonificacao', 'motivo', btrim(p_motivo), 'por', v_uid, 'bonificacao', v_calc->'endereco_entrega'->'bonificacao',
                               'total_antes', v.valor_liquido, 'total_depois', (v_calc->>'valor_total')::numeric), false);
    v_conc := public.conceder_bonificacao(v.parceiro_id, 'pedido_bonificado', v_bonif_motivo, v_bonif_aut, NULL, v.id, NULL, v_bonif_obs);
    v_rot := public.rotear_pedido(v.id)::jsonb;
    RETURN jsonb_build_object('ok', true, 'id_externo', v.id_externo, 'valor', (v_calc->>'valor_total')::numeric, 'valor_total', (v_calc->>'valor_total')::numeric,
      'forma', 'sem_pagamento', 'provisao_id', NULL, 'link_pagamento', NULL, 'pix_copia_cola', NULL,
      'precisa_novo_link_cartao', false, 'precisa_novo_link_pix', false, 'bonificacao', v_conc, 'roteamento', v_rot,
      'estagio', (SELECT estagio FROM pedidos WHERE id = v.id), 'meio_anterior', v_atual, 'meio', 'bonificacao');
  END IF;

  -- ===== BONIFICACAO -> COBRADO =====
  IF v_atual = 'bonificacao' THEN
    SELECT id INTO v_regra FROM regras_pagamento_pedido WHERE codigo = v_meio AND ativo AND espera_pagamento;
    IF v_regra IS NULL THEN RAISE EXCEPTION 'Regra de pagamento % inexistente ou sem portao.', v_meio; END IF;
    SELECT id INTO v_natureza FROM naturezas_operacao WHERE codigo = 'venda' AND ativo;
    IF v_natureza IS NULL THEN RAISE EXCEPTION 'Natureza venda inexistente ou inativa.'; END IF;
    IF EXISTS (SELECT 1 FROM xpm_pedido_fila_b2c WHERE pedido_id = v.id AND nf_id IS NULL AND status NOT IN ('pendente','erro')) THEN
      RAISE EXCEPTION 'Pedido % ja esta sendo enviado a XPM — nao volta a cobranca.', v.id_externo USING ERRCODE='22023'; END IF;

    -- itens a varejo e frete pela regra normal da modalidade gravada (mesmo calculo da criacao)
    SELECT jsonb_build_object('cep', cep, 'logradouro', logradouro, 'numero', numero, 'complemento', endereco_complemento,
                              'bairro', bairro, 'cidade', cidade, 'uf', uf) INTO v_cli FROM parceiros_comerciais WHERE id = v.parceiro_id;
    v_end := coalesce(v.endereco_entrega, '{}'::jsonb) - 'frete' - 'bonificacao' - 'desconto' - 'socio' - 'modal' - 'local' - 'transportadora_id' - 'servico';
    v_entrega := jsonb_strip_nulls(jsonb_build_object(
      'modo', lower(coalesce(v.endereco_entrega->>'modal','')),
      'centro_codigo', (SELECT codigo FROM centro_distribuicao WHERE id = v.origem_centro_id),
      'endereco', CASE WHEN nullif(v_end->>'cep','') IS NOT NULL THEN v_end END,
      'transportadora_id', v.endereco_entrega->>'transportadora_id',
      'servico', v.endereco_entrega->>'servico',
      'cotacao_id', v.endereco_entrega->'frete'->>'cotacao_id'));
    SELECT coalesce(jsonb_agg(jsonb_build_object('sku', e->>'sku', 'quantidade', (e->>'quantidade')::numeric) ORDER BY o), '[]'::jsonb) INTO v_itens
      FROM jsonb_array_elements(coalesce(v.itens_json,'[]'::jsonb)) WITH ORDINALITY t(e, o);
    v_calc := public.fn_vd_calcular(coalesce(v_cli, '{}'::jsonb), v_itens, v_entrega);

    -- desfaz a descida (Bling/XPM) e o registro da bonificacao
    v_fila_ant := public.fn_vd_cancelar_descida_bling(v.id, 'Bonificacao virou cobranca: ' || btrim(p_motivo));
    DELETE FROM xpm_pedido_fila_b2c WHERE pedido_id = v.id AND nf_id IS NULL AND status IN ('pendente','erro');
    DELETE FROM concessao_ocorrencia WHERE pedido_id = v.id AND instrumento = 'pedido_bonificado';

    v_obs := regexp_replace(coalesce(v.observacao_pedido,''), '(^| · )Bonificacao \([^)]*\) aut\. [^·]*', '', 'g');
    v_estagio_ant := v.estagio;
    UPDATE pedidos SET regra_pagamento_id = v_regra, natureza_operacao_id = v_natureza,
           forma_solicitada = CASE WHEN v_meio IN ('pix','pix_safra') THEN 'pix' ELSE 'cartao' END,
           condicao_solicitada = CASE v_meio WHEN 'pix' THEN 'PIX a vista' WHEN 'pix_safra' THEN 'PIX pelo Safra' WHEN 'cartao_maquininha' THEN 'Cartão maquininha à vista' ELSE 'Cartão 1x' END,
           valor_bruto = (v_calc->>'valor_itens')::numeric, valor_frete = (v_calc->>'frete_cobrado')::numeric, valor_liquido = (v_calc->>'valor_total')::numeric,
           frete_tipo = v_calc->>'frete_tipo', estimativa_frete_valor = nullif((v_calc->>'custo_frete')::numeric, 0),
           endereco_entrega = v_calc->'endereco_entrega', itens_json = v_calc->'itens_json', desconto_pct = (v_calc->>'desconto_pct')::numeric,
           observacao_pedido = nullif(concat_ws(' · ', nullif(btrim(v_obs, ' ·'),''), v_calc->>'obs_beneficio'), ''),
           bling_id_destino = NULL
     WHERE id = v.id;
    UPDATE pedidos SET estagio = 'aguardando_pagamento' WHERE id = v.id AND estagio <> 'aguardando_pagamento';
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
    VALUES (v.id, 'alterado', v_estagio_ant, 'aguardando_pagamento', 'Meio de pagamento trocado de bonificacao para ' || v_meio || ': ' || btrim(p_motivo) ||
            CASE WHEN v_fila_ant->>'bling_pedido_id' IS NOT NULL THEN ' · pedido Bling nº ' || coalesce(v_fila_ant->>'bling_pedido_numero', v_fila_ant->>'bling_pedido_id') || ' cancelado' ELSE '' END,
            jsonb_build_object('de', 'bonificacao', 'para', v_meio, 'motivo', btrim(p_motivo), 'por', v_uid, 'bling_antes', v_fila_ant,
                               'total_antes', v.valor_liquido, 'total_depois', (v_calc->>'valor_total')::numeric), false);
    UPDATE analises_credito SET formas_aceitas = ARRAY[CASE WHEN v_meio IN ('pix','pix_safra') THEN 'pix' ELSE 'cartao' END] WHERE pedido_id = v.id;
    v_rem := public.vd_remontar_pagamento(v.id);
    RETURN v_rem || jsonb_build_object('valor_total', (v_calc->>'valor_total')::numeric, 'avisos', v_calc->'avisos', 'meio_anterior', 'bonificacao', 'meio', v_meio);
  END IF;

  -- ===== COBRADO -> COBRADO (inalterado) =====
  v_slug := CASE v_meio WHEN 'pix' THEN 'pix_antecipado' WHEN 'pix_safra' THEN 'pix_safra' WHEN 'cartao_maquininha' THEN 'cartao_maquininha' ELSE 'cartao_a_vista' END;
  v_alt := public.alterar_pagamento_pedido(v.id, v_slug, 'Pedidos Site SP — troca de meio: ' || btrim(p_motivo));
  UPDATE analises_credito SET formas_aceitas = ARRAY[CASE WHEN v_meio IN ('pix','pix_safra') THEN 'pix' ELSE 'cartao' END] WHERE pedido_id = v.id;
  IF v_meio IN ('cartao_maquininha','pix') THEN
    UPDATE pagamento_link SET erro = 'Meio trocado para ' || v_meio || ' — link será cancelado no Safra' WHERE pedido_id = v.id AND status IN ('criando','aberto');
  END IF;
  SELECT pr.id INTO v_portao FROM provisao_recebimento pr
   WHERE pr.pedido_id = v.id AND pr.eh_portao AND pr.pago_em IS NULL AND coalesce(pr.status,'') <> 'cancelada'
   ORDER BY pr.created_at DESC LIMIT 1;
  IF v_meio IN ('cartao','cartao_maquininha') AND v_atual IN ('cartao','cartao_maquininha') AND v_portao IS NOT NULL THEN
    SELECT jsonb_build_object('ok', true, 'id_externo', v.id_externo, 'valor', p.valor_liquido, 'forma', 'cartao', 'provisao_id', v_portao,
      'link_pagamento', NULL, 'pix_copia_cola', NULL, 'precisa_novo_link_cartao', v_meio = 'cartao', 'precisa_novo_link_pix', false)
      INTO v_rem FROM pedidos p WHERE p.id = v.id;
  ELSE
    v_rem := public.vd_remontar_pagamento(v.id);
  END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (v.id, 'alterado', 'Meio de pagamento trocado de ' || coalesce(v_atual,'—') || ' para ' || v_meio || ': ' || btrim(p_motivo),
          jsonb_build_object('de', v_atual, 'para', v_meio, 'motivo', btrim(p_motivo), 'por', v_uid), false);
  RETURN v_rem || jsonb_build_object('meio_anterior', v_atual, 'meio', v_meio);
END $function$;
REVOKE ALL ON FUNCTION public.vd_trocar_meio_pagamento(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vd_trocar_meio_pagamento(uuid, text, text, jsonb) TO authenticated, service_role;