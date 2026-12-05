SET LOCAL lock_timeout = '3s';

ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS nsu_maquininha text
  CONSTRAINT pedidos_nsu_maquininha_digitos CHECK (nsu_maquininha ~ '^[0-9]+$');
COMMENT ON COLUMN public.pedidos.nsu_maquininha IS 'VD-MAQUININHA-CONCILIA-SAFRAPAY (05/12/2026): NSU da maquininha informado no pedido Site SP (só dígitos). Casa com safrapay_venda.nsu para confirmar o pagamento.';

-- novo tipo de evento
DO $$
DECLARE v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conrelid = 'public.pedido_eventos'::regclass AND conname = 'pedido_eventos_tipo_evento_check';
  IF position('pagamento_confirmado_safrapay' in v_def) = 0 THEN
    IF position('''expectativa_cliente_definida''::text]' in v_def) = 0 THEN
      RAISE EXCEPTION 'patch tipo_evento: trecho nao encontrado';
    END IF;
    v_def := replace(v_def, '''expectativa_cliente_definida''::text]', '''expectativa_cliente_definida''::text, ''pagamento_confirmado_safrapay''::text]');
    EXECUTE 'ALTER TABLE public.pedido_eventos DROP CONSTRAINT pedido_eventos_tipo_evento_check';
    EXECUTE 'ALTER TABLE public.pedido_eventos ADD CONSTRAINT pedido_eventos_tipo_evento_check ' || v_def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_vd_nsu_normalizar(p_nsu text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(regexp_replace(coalesce(p_nsu, ''), '\D', '', 'g'), '')
$$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_momento(p_data date, p_hora text)
RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
  SELECT (p_data + coalesce(nullif(replace(coalesce(p_hora, ''), '.', ':'), '')::time, time '00:00')) AT TIME ZONE 'America/Sao_Paulo'
$$;

-- Quem já usa este NSU (outro pedido ou título). NULL = livre.
CREATE OR REPLACE FUNCTION public.fn_safrapay_nsu_dono(p_nsu text, p_pedido_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT p.id_externo FROM pedidos p
      WHERE p.nsu_maquininha = p_nsu AND p.id <> p_pedido_id AND p.cancelado_em IS NULL LIMIT 1),
    (SELECT coalesce(p.id_externo, c.pedido_id::text) FROM captura_cartao c LEFT JOIN pedidos p ON p.id = c.pedido_id
      WHERE c.nsu = p_nsu AND c.pedido_id <> p_pedido_id AND c.confirmada_em IS NOT NULL LIMIT 1),
    (SELECT coalesce(p.id_externo, 'título ' || t.numero_titulo) FROM titulo_a_receber t LEFT JOIN pedidos p ON p.id = t.pedido_id
      WHERE t.autorizacao_cartao = p_nsu AND t.status NOT IN ('cancelado', 'devolvido')
        AND t.pedido_id IS DISTINCT FROM p_pedido_id LIMIT 1))
$$;

-- Avaliação de UM pedido VD maquininha (somente leitura). Fonte única da regra.
CREATE OR REPLACE FUNCTION public.fn_vd_maquininha_avaliar(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v record; v_aberto numeric; s record; v_dono text;
BEGIN
  SELECT p.id, p.id_externo, p.estagio, p.cancelado_em, p.origem, p.nsu_maquininha, r.codigo AS regra
    INTO v FROM pedidos p LEFT JOIN regras_pagamento_pedido r ON r.id = p.regra_pagamento_id
   WHERE p.id = p_pedido_id;
  IF v.id IS NULL OR v.origem <> 'venda_direta' OR v.regra IS DISTINCT FROM 'cartao_maquininha'
     OR v.cancelado_em IS NOT NULL OR v.estagio <> 'aguardando_pagamento' THEN
    RETURN jsonb_build_object('situacao', 'fora');
  END IF;
  SELECT coalesce(sum(valor), 0) INTO v_aberto FROM provisao_recebimento
   WHERE pedido_id = p_pedido_id AND lower(coalesce(tipo_pagamento, '')) = 'cartao'
     AND pago_em IS NULL AND coalesce(status, '') <> 'cancelada';
  IF v_aberto <= 0 THEN RETURN jsonb_build_object('situacao', 'fora'); END IF;
  IF v.nsu_maquininha IS NULL THEN
    RETURN jsonb_build_object('situacao', 'sem_nsu', 'valor_a_pagar', round(v_aberto, 2));
  END IF;
  SELECT * INTO s FROM safrapay_venda sv WHERE sv.nsu = v.nsu_maquininha AND NOT coalesce(sv.eh_teste, false)
   ORDER BY sv.importado_em DESC NULLS LAST LIMIT 1;
  IF s.nsu IS NULL THEN
    RETURN jsonb_build_object('situacao', 'nsu_sem_venda', 'nsu', v.nsu_maquininha, 'valor_a_pagar', round(v_aberto, 2),
      'motivo', 'NSU ainda não apareceu nas vendas Safrapay importadas');
  END IF;
  v_dono := public.fn_safrapay_nsu_dono(v.nsu_maquininha, p_pedido_id);
  RETURN jsonb_build_object(
    'situacao', CASE WHEN v_dono IS NOT NULL THEN 'nsu_duplicado'
                     WHEN abs(round(s.valor_bruto, 2) - round(v_aberto, 2)) > 0.01 THEN 'valor_diverge'
                     ELSE 'confirmavel' END,
    'motivo', CASE WHEN v_dono IS NOT NULL THEN 'NSU já vinculado a ' || v_dono
                   WHEN abs(round(s.valor_bruto, 2) - round(v_aberto, 2)) > 0.01 THEN
                     format('valor diverge (pedido %s × Safrapay %s)', to_char(round(v_aberto, 2), 'FM999G999G990D00'), to_char(round(s.valor_bruto, 2), 'FM999G999G990D00'))
                   END,
    'valor_a_pagar', round(v_aberto, 2),
    'venda', jsonb_build_object('nsu', s.nsu, 'data_hora', public.fn_safrapay_venda_momento(s.data_venda, s.hora),
      'autorizacao', s.autorizacao, 'terminal', s.terminal, 'produto', s.produto, 'modalidade', s.modalidade,
      'parcelas', s.parcelas, 'valor_bruto', s.valor_bruto, 'valor_liquido', s.valor_liquido, 'arquivo_origem', s.arquivo_origem));
END $$;

-- Confirma pela MESMA porta da maquininha (fn_confirmar_captura_cartao). Nunca lança: devolve o resultado.
CREATE OR REPLACE FUNCTION public.fn_vd_maquininha_tentar_confirmar(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE a jsonb; vd jsonb; v_res jsonb; v_claims text; v_sub text; v_adq uuid;
BEGIN
  PERFORM 1 FROM pedidos WHERE id = p_pedido_id FOR UPDATE;
  a := public.fn_vd_maquininha_avaliar(p_pedido_id);
  IF a->>'situacao' <> 'confirmavel' THEN RETURN a || jsonb_build_object('confirmado', false); END IF;
  vd := a->'venda';
  SELECT id INTO v_adq FROM adquirente WHERE lower(nome) = 'safrapay' LIMIT 1;
  -- A prova é a venda Safrapay, não quem disparou: roda como sistema.
  v_claims := current_setting('request.jwt.claims', true);
  v_sub := current_setting('request.jwt.claim.sub', true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    v_res := public.fn_confirmar_captura_cartao(p_pedido_id, (a->>'valor_a_pagar')::numeric, vd->>'nsu',
      greatest(coalesce((vd->>'parcelas')::int, 1), 1), (vd->>'data_hora')::timestamptz, NULL, v_adq,
      vd->>'produto', 'Safrapay: venda importada (' || coalesce(vd->>'arquivo_origem', '?') || ')');
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (p_pedido_id, 'erro_automacao', 'Venda Safrapay casou pelo NSU, mas a confirmação falhou: ' || SQLERRM,
            jsonb_build_object('origem', 'fn_vd_maquininha_tentar_confirmar', 'venda', vd, 'erro', SQLERRM), true, 'sistema', 'safrapay');
    RETURN a || jsonb_build_object('confirmado', false, 'erro', SQLERRM);
  END;
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'pagamento_confirmado_safrapay',
          format('Pagamento confirmado pela venda Safrapay NSU %s (R$ %s)', vd->>'nsu', vd->>'valor_bruto'),
          vd || jsonb_build_object('valor_a_pagar', a->'valor_a_pagar', 'confirmacao', v_res), true, 'sistema', 'safrapay');
  RETURN a || jsonb_build_object('confirmado', true, 'confirmacao', v_res);
END $$;

-- Grava o NSU (uso interno: RPC da tela e ponte do FOP).
CREATE OR REPLACE FUNCTION public.fn_vd_gravar_nsu_maquininha(p_pedido_id uuid, p_nsu text, p_origem text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v record; v_nsu text := public.fn_vd_nsu_normalizar(p_nsu);
BEGIN
  IF nullif(btrim(coalesce(p_nsu, '')), '') IS NOT NULL AND v_nsu IS NULL THEN
    RAISE EXCEPTION 'NSU da maquininha deve ter só números.' USING ERRCODE = '22023';
  END IF;
  SELECT p.id, p.id_externo, p.origem, p.cancelado_em, p.nsu_maquininha, r.codigo AS regra
    INTO v FROM pedidos p LEFT JOIN regras_pagamento_pedido r ON r.id = p.regra_pagamento_id WHERE p.id = p_pedido_id FOR UPDATE OF p;
  IF v.id IS NULL OR v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Pedido Site SP nao encontrado.' USING ERRCODE = '22023'; END IF;
  IF v.regra IS DISTINCT FROM 'cartao_maquininha' THEN
    RAISE EXCEPTION 'Pedido % nao e cartao maquininha.', v.id_externo USING ERRCODE = '22023';
  END IF;
  IF v.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido % cancelado.', v.id_externo USING ERRCODE = '22023'; END IF;
  IF v.nsu_maquininha IS DISTINCT FROM v_nsu THEN
    UPDATE pedidos SET nsu_maquininha = v_nsu WHERE id = p_pedido_id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
    VALUES (p_pedido_id, 'alterado',
            CASE WHEN v_nsu IS NULL THEN 'NSU da maquininha removido' ELSE 'NSU da maquininha: ' || v_nsu END,
            jsonb_build_object('campo', 'nsu_maquininha', 'antes', v.nsu_maquininha, 'depois', v_nsu, 'origem', p_origem),
            auth.uid(), false, CASE WHEN auth.uid() IS NULL THEN 'sistema' ELSE 'humano' END, p_origem);
  END IF;
  IF v_nsu IS NULL THEN RETURN jsonb_build_object('ok', true, 'nsu', NULL, 'situacao', 'sem_nsu', 'confirmado', false); END IF;
  RETURN jsonb_build_object('ok', true, 'nsu', v_nsu) || public.fn_vd_maquininha_tentar_confirmar(p_pedido_id);
END $$;

-- RPC da tela (Novo/Editar).
CREATE OR REPLACE FUNCTION public.fn_vd_definir_nsu_maquininha(p_pedido_id uuid, p_nsu text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF NOT (public.tem_permissao('tela.venda_direta_novo', v_uid) OR public.tem_permissao('tela.venda_direta_gestao', v_uid)) THEN
    RAISE EXCEPTION 'Sem permissao para editar pedido do Site SP.' USING ERRCODE = '42501';
  END IF;
  RETURN public.fn_vd_gravar_nsu_maquininha(p_pedido_id, p_nsu, 'tela');
END $$;

-- Botão "Confirmar com esta venda" (sugestão): mesma porta; recusa se não confirmar.
CREATE OR REPLACE FUNCTION public.fn_vd_confirmar_com_safrapay(p_pedido_id uuid, p_nsu text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE r jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF NOT (usuario_tem_acao('acao.pedido_dinheiro') OR usuario_tem_acao('acao.cobranca_receber')) THEN
    RAISE EXCEPTION 'Sem permissao (acao.pedido_dinheiro ou acao.cobranca_receber).' USING ERRCODE = '42501';
  END IF;
  r := public.fn_vd_gravar_nsu_maquininha(p_pedido_id, p_nsu, 'sugestao_safrapay');
  IF NOT coalesce((r->>'confirmado')::boolean, false) THEN
    RAISE EXCEPTION 'Pagamento nao confirmado: %', coalesce(r->>'erro', r->>'motivo', r->>'situacao') USING ERRCODE = '22023';
  END IF;
  RETURN r;
END $$;

-- Leitura para gaveta e lista: pendências (com NSU) e sugestões (sem NSU).
CREATE OR REPLACE FUNCTION public.fn_vd_maquininha_safrapay_lista(p_pedido_id uuid DEFAULT NULL)
RETURNS TABLE(pedido_id uuid, id_externo text, situacao text, motivo text, nsu text, data_hora timestamptz,
              valor_bruto numeric, valor_liquido numeric, produto text, parcelas int, autorizacao text, terminal text, valor_a_pagar numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_uid uuid := auth.uid(); p record; a jsonb;
BEGIN
  IF v_uid IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_novo', v_uid) OR public.tem_permissao('tela.venda_direta_gestao', v_uid)) THEN
    RAISE EXCEPTION 'Sem permissao para Pedidos Site SP.' USING ERRCODE = '42501';
  END IF;
  FOR p IN SELECT pe.id, pe.id_externo, pe.recebido_em FROM pedidos pe JOIN regras_pagamento_pedido r ON r.id = pe.regra_pagamento_id
            WHERE pe.origem = 'venda_direta' AND r.codigo = 'cartao_maquininha' AND pe.cancelado_em IS NULL
              AND pe.estagio = 'aguardando_pagamento' AND (p_pedido_id IS NULL OR pe.id = p_pedido_id) LOOP
    a := public.fn_vd_maquininha_avaliar(p.id);
    IF a->>'situacao' = 'sem_nsu' THEN
      RETURN QUERY
        SELECT p.id, p.id_externo, 'sugestao'::text, NULL::text, s.nsu, public.fn_safrapay_venda_momento(s.data_venda, s.hora),
               s.valor_bruto, s.valor_liquido, s.produto, s.parcelas, s.autorizacao, s.terminal, (a->>'valor_a_pagar')::numeric
          FROM safrapay_venda s
         WHERE NOT coalesce(s.eh_teste, false)
           AND abs(round(s.valor_bruto, 2) - (a->>'valor_a_pagar')::numeric) <= 0.01
           AND s.data_venda BETWEEN (p.recebido_em AT TIME ZONE 'America/Sao_Paulo')::date - 1 AND (p.recebido_em AT TIME ZONE 'America/Sao_Paulo')::date + 3
           AND public.fn_safrapay_nsu_dono(s.nsu, p.id) IS NULL
         ORDER BY s.data_venda, s.hora;
    ELSIF a->>'situacao' IN ('nsu_duplicado', 'valor_diverge', 'confirmavel', 'nsu_sem_venda') THEN
      RETURN QUERY SELECT p.id, p.id_externo, a->>'situacao', a->>'motivo', coalesce(a->'venda'->>'nsu', a->>'nsu'),
        (a->'venda'->>'data_hora')::timestamptz, (a->'venda'->>'valor_bruto')::numeric, (a->'venda'->>'valor_liquido')::numeric,
        a->'venda'->>'produto', (a->'venda'->>'parcelas')::int, a->'venda'->>'autorizacao', a->'venda'->>'terminal',
        (a->>'valor_a_pagar')::numeric;
    END IF;
  END LOOP;
END $$;

-- Gatilhos (adiados para o fim da transação: provisões e importação já gravadas)
CREATE OR REPLACE FUNCTION public.trg_fn_vd_nsu_maquininha_confirma()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
BEGIN
  IF NEW.nsu_maquininha IS NOT NULL AND NEW.origem = 'venda_direta' THEN
    PERFORM public.fn_vd_maquininha_tentar_confirmar(NEW.id);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_vd_nsu_maquininha_confirma ON public.pedidos;
CREATE CONSTRAINT TRIGGER trg_vd_nsu_maquininha_confirma
  AFTER INSERT OR UPDATE OF nsu_maquininha ON public.pedidos
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.nsu_maquininha IS NOT NULL)
  EXECUTE FUNCTION public.trg_fn_vd_nsu_maquininha_confirma();

CREATE OR REPLACE FUNCTION public.trg_fn_safrapay_venda_confirma_vd()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_id uuid;
BEGIN
  IF coalesce(NEW.eh_teste, false) OR NEW.nsu IS NULL THEN RETURN NULL; END IF;
  FOR v_id IN SELECT id FROM pedidos WHERE nsu_maquininha = NEW.nsu AND origem = 'venda_direta' AND cancelado_em IS NULL LOOP
    PERFORM public.fn_vd_maquininha_tentar_confirmar(v_id);
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_safrapay_venda_confirma_vd ON public.safrapay_venda;
CREATE CONSTRAINT TRIGGER trg_safrapay_venda_confirma_vd
  AFTER INSERT OR UPDATE OF nsu, valor_bruto, eh_teste ON public.safrapay_venda
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_safrapay_venda_confirma_vd();

-- NSU informado no "Anexar comprovante" (captura) vira o NSU do pedido VD maquininha.
CREATE OR REPLACE FUNCTION public.trg_fn_captura_nsu_para_pedido_vd()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_nsu text := public.fn_vd_nsu_normalizar(NEW.nsu);
BEGIN
  IF v_nsu IS NULL THEN RETURN NULL; END IF;
  UPDATE pedidos p SET nsu_maquininha = v_nsu
    FROM regras_pagamento_pedido r
   WHERE p.id = NEW.pedido_id AND r.id = p.regra_pagamento_id AND r.codigo = 'cartao_maquininha'
     AND p.origem = 'venda_direta' AND p.nsu_maquininha IS NULL;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_captura_nsu_para_pedido_vd ON public.captura_cartao;
CREATE TRIGGER trg_captura_nsu_para_pedido_vd
  AFTER INSERT ON public.captura_cartao
  FOR EACH ROW WHEN (NEW.nsu IS NOT NULL)
  EXECUTE FUNCTION public.trg_fn_captura_nsu_para_pedido_vd();

-- Acesso
REVOKE ALL ON FUNCTION public.fn_safrapay_nsu_dono(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_vd_maquininha_avaliar(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_vd_maquininha_tentar_confirmar(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_vd_gravar_nsu_maquininha(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_vd_nsu_maquininha_confirma() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_safrapay_venda_confirma_vd() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fn_captura_nsu_para_pedido_vd() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_vd_definir_nsu_maquininha(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_vd_confirmar_com_safrapay(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_vd_maquininha_safrapay_lista(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_definir_nsu_maquininha(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_confirmar_com_safrapay(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_maquininha_safrapay_lista(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_gravar_nsu_maquininha(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_maquininha_avaliar(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_maquininha_tentar_confirmar(uuid) TO service_role;

-- Testes (cada cenário desfeito por exceção; a migration falha se a regra divergir)
DO $$
DECLARE v_id uuid; v_outro uuid; a jsonb; n int;
BEGIN
  SELECT id INTO v_id FROM pedidos WHERE id_externo = 'VD-0105';
  IF v_id IS NULL OR (SELECT estagio FROM pedidos WHERE id = v_id) <> 'aguardando_pagamento' THEN
    RAISE NOTICE 'testes pulados: VD-0105 fora do cenario'; RETURN;
  END IF;
  -- 1) sem NSU: só sugere, não confirma
  SELECT count(*) INTO n FROM public.fn_vd_maquininha_safrapay_lista(v_id) l WHERE l.situacao = 'sugestao' AND l.nsu = '17863329806';
  IF n <> 1 THEN RAISE EXCEPTION 'teste sugestao: esperado 1, veio %', n; END IF;
  IF (SELECT estagio FROM pedidos WHERE id = v_id) <> 'aguardando_pagamento' THEN RAISE EXCEPTION 'teste sugestao: confirmou sozinho'; END IF;
  -- 2) NSU exato confirma
  BEGIN
    a := public.fn_vd_gravar_nsu_maquininha(v_id, '17863329806', 'teste');
    IF NOT coalesce((a->>'confirmado')::boolean, false) THEN RAISE EXCEPTION 'teste exato: nao confirmou: %', a; END IF;
    IF NOT EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v_id AND tipo_evento = 'pagamento_confirmado_safrapay' AND ator_tipo = 'sistema') THEN
      RAISE EXCEPTION 'teste exato: sem evento'; END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'desfaz';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  -- 3) valor divergente vai para a fila
  BEGIN
    UPDATE safrapay_venda SET valor_bruto = valor_bruto + 1 WHERE nsu = '17863329806';
    a := public.fn_vd_gravar_nsu_maquininha(v_id, '17863329806', 'teste');
    IF a->>'situacao' <> 'valor_diverge' OR coalesce((a->>'confirmado')::boolean, false) OR position('valor diverge' in a->>'motivo') = 0 THEN
      RAISE EXCEPTION 'teste valor: %', a; END IF;
    SELECT count(*) INTO n FROM public.fn_vd_maquininha_safrapay_lista(v_id) l WHERE l.situacao = 'valor_diverge';
    IF n <> 1 THEN RAISE EXCEPTION 'teste valor: fila sem item'; END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'desfaz';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  -- 4) NSU já usado por outro pedido vai para a fila
  BEGIN
    SELECT id INTO v_outro FROM pedidos WHERE origem = 'venda_direta' AND id <> v_id AND cancelado_em IS NULL LIMIT 1;
    UPDATE pedidos SET nsu_maquininha = '17863329806' WHERE id = v_outro;
    a := public.fn_vd_gravar_nsu_maquininha(v_id, '17863329806', 'teste');
    IF a->>'situacao' <> 'nsu_duplicado' OR coalesce((a->>'confirmado')::boolean, false) OR position('NSU já vinculado a' in a->>'motivo') = 0 THEN
      RAISE EXCEPTION 'teste duplicado: %', a; END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'desfaz';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;
  -- 5) NSU com letras é recusado
  BEGIN
    PERFORM public.fn_vd_gravar_nsu_maquininha(v_id, 'abc', 'teste');
    RAISE EXCEPTION 'teste formato: aceitou';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;

-- Backfill: NSU digitado na observação/instrução que bate com venda Safrapay de mesmo valor
UPDATE public.pedidos p SET nsu_maquininha = m.nsu
  FROM (
    SELECT DISTINCT ON (pe.id) pe.id, s.nsu
      FROM pedidos pe
      JOIN regras_pagamento_pedido r ON r.id = pe.regra_pagamento_id AND r.codigo = 'cartao_maquininha'
      CROSS JOIN LATERAL (SELECT (regexp_matches(coalesce(pe.observacao_pedido, '') || ' ' || coalesce(pe.instrucao_expedicao, ''), '\d+', 'g'))[1] AS dig) d
      JOIN safrapay_venda s ON s.nsu = d.dig AND NOT coalesce(s.eh_teste, false)
     WHERE pe.origem = 'venda_direta' AND pe.cancelado_em IS NULL AND pe.estagio = 'aguardando_pagamento' AND pe.nsu_maquininha IS NULL
       AND abs(round(s.valor_bruto, 2) - (SELECT coalesce(sum(valor), 0) FROM provisao_recebimento pr
             WHERE pr.pedido_id = pe.id AND lower(coalesce(pr.tipo_pagamento, '')) = 'cartao' AND pr.pago_em IS NULL AND coalesce(pr.status, '') <> 'cancelada')) <= 0.01
  ) m
 WHERE p.id = m.id;