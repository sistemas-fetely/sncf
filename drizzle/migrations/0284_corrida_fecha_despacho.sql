-- CORRIDA-FECHA-DESPACHO (10/12/2026, Flávio): a corrida da Lalamove é a fonte da data real de despacho
-- (coleta) e de entrega (conclusão). Pedido parado em Despacho na Mesa SP sai pela corrida; pedido já
-- despachado/entregue na mão tem as datas corrigidas, com o valor anterior guardado no evento.

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS despachado_em timestamptz,
  ADD COLUMN IF NOT EXISTS despachado_fonte text;
COMMENT ON COLUMN public.pedidos.despachado_em IS 'Saída real para entrega. Mesa SP grava no despacho; corrida da transportadora (coleta) corrige.';
COMMENT ON COLUMN public.pedidos.despachado_fonte IS 'mesa_sp | corrida';

SET LOCAL session_replication_role = replica;
UPDATE public.pedidos p
   SET despachado_em = e.ultimo, despachado_fonte = 'mesa_sp'
  FROM (SELECT pedido_id, max(criado_em) AS ultimo FROM public.pedido_eventos
         WHERE tipo_evento = 'mesa_despachado' GROUP BY pedido_id) e
 WHERE e.pedido_id = p.id AND p.despachado_em IS NULL;
SET LOCAL session_replication_role = origin;

CREATE OR REPLACE FUNCTION public.fn_trg_pedido_despachado_em()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE pedidos SET despachado_em = NEW.criado_em, despachado_fonte = 'mesa_sp' WHERE id = NEW.pedido_id;
  RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS trg_pedido_despachado_em ON public.pedido_eventos;
CREATE TRIGGER trg_pedido_despachado_em AFTER INSERT ON public.pedido_eventos
  FOR EACH ROW WHEN (NEW.tipo_evento = 'mesa_despachado') EXECUTE FUNCTION public.fn_trg_pedido_despachado_em();

CREATE OR REPLACE FUNCTION public.fn_mesa_sp_parado_no_despacho(p_pedido_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM pedidos p
     WHERE p.id = p_pedido_id AND p.cancelado_em IS NULL AND p.canal = 'B2C' AND p.estagio = 'em_separacao'
       AND upper(coalesce(public.fn_mesa_sp_modal_do_pedido(p.id), '')) = 'FRETE_FETELY'
       AND EXISTS (SELECT 1 FROM pedido_eventos d WHERE d.pedido_id = p.id AND d.tipo_evento = 'mesa_documentos_ok'
                     AND d.criado_em > coalesce((SELECT max(e.criado_em) FROM pedido_eventos e
                                                  WHERE e.pedido_id = p.id AND e.tipo_evento = 'mesa_embalado'), '-infinity'::timestamptz))
       AND NOT EXISTS (SELECT 1 FROM pedido_eventos x WHERE x.pedido_id = p.id AND x.tipo_evento = 'mesa_despachado'
                         AND x.criado_em > (SELECT max(d.criado_em) FROM pedido_eventos d
                                             WHERE d.pedido_id = p.id AND d.tipo_evento = 'mesa_documentos_ok')));
$function$;

CREATE OR REPLACE FUNCTION public.fn_corrida_aplicar_datas(p_pedido_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_desp timestamptz; v_ent timestamptz; v_cods text; p record; v_mud jsonb := '{}'::jsonb;
BEGIN
  SELECT min(coalesce(c.coleta_em, c.criada_em)), max(c.concluida_em),
         string_agg('#' || c.codigo_externo, ', ' ORDER BY c.criada_em)
    INTO v_desp, v_ent, v_cods
    FROM transportadora_corrida_pedido cp JOIN transportadora_corrida c ON c.id = cp.corrida_id
   WHERE cp.pedido_id = p_pedido_id AND c.status = 'concluida';
  IF v_desp IS NULL THEN RETURN v_mud; END IF;

  SELECT id, estagio, despachado_em, entregue_em INTO p FROM pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF p.estagio NOT IN ('em_transporte', 'entregue') THEN RETURN v_mud; END IF;

  IF p.despachado_em IS DISTINCT FROM v_desp THEN
    v_mud := v_mud || jsonb_build_object('despachado_em', jsonb_build_object('de', p.despachado_em, 'para', v_desp));
  END IF;
  IF p.entregue_em IS NOT NULL AND v_ent IS NOT NULL AND p.entregue_em IS DISTINCT FROM v_ent THEN
    v_mud := v_mud || jsonb_build_object('entregue_em', jsonb_build_object('de', p.entregue_em, 'para', v_ent));
  END IF;
  IF v_mud = '{}'::jsonb THEN RETURN v_mud; END IF;

  UPDATE pedidos
     SET despachado_em = v_desp, despachado_fonte = 'corrida',
         entregue_em = CASE WHEN entregue_em IS NOT NULL AND v_ent IS NOT NULL THEN v_ent ELSE entregue_em END
   WHERE id = p_pedido_id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'alterado', 'Datas de despacho/entrega ajustadas pela corrida ' || v_cods,
          v_mud || jsonb_build_object('acao', 'datas_corrigidas_corrida', 'corridas', v_cods, 'auth_uid', auth.uid()),
          true, 'sistema', 'fn_corrida_aplicar_datas');
  RETURN v_mud;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_corrida_vincular(p_corrida_id uuid, p_pedidos uuid[], p_criterio text, p_classificacao text, p_origem text DEFAULT 'manual'::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
-- 10/12/2026 CORRIDA-FECHA-DESPACHO: pedido parado em Despacho sai pela corrida (Mesa SP, executor da transportadora);
--   datas de despacho/entrega passam a ser as da corrida (fn_corrida_aplicar_datas). Falha de um pedido vira aviso.
DECLARE v_uid uuid := auth.uid(); c record; v_pesos numeric[]; v_vals numeric[]; i int; p record;
        v_entregues int := 0; v_despachados int := 0; v_datas int := 0; v_avisos text[] := '{}';
        v_exec text; v_exec_modal text;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão para vincular corridas.' USING ERRCODE='42501'; END IF;
  IF p_classificacao NOT IN ('pedido','interna','a_classificar') THEN RAISE EXCEPTION 'Classificação inválida: %', p_classificacao; END IF;
  IF p_origem NOT IN ('auto','manual') THEN RAISE EXCEPTION 'Origem inválida: %', p_origem; END IF;
  SELECT * INTO c FROM transportadora_corrida WHERE id = p_corrida_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Corrida não encontrada.'; END IF;
  IF EXISTS (SELECT 1 FROM transportadora_corrida_pedido WHERE corrida_id = c.id) THEN
    RAISE EXCEPTION 'Corrida % já tem pedido vinculado — desvincule antes.', c.codigo_externo;
  END IF;

  IF p_classificacao <> 'pedido' THEN
    IF coalesce(array_length(p_pedidos,1),0) > 0 THEN RAISE EXCEPTION 'Corrida % sem pedido não leva lista de pedidos.', p_classificacao; END IF;
    UPDATE transportadora_corrida SET classificacao = p_classificacao, atualizado_em = now() WHERE id = c.id;
    RETURN jsonb_build_object('ok', true, 'classificacao', p_classificacao);
  END IF;

  IF coalesce(array_length(p_pedidos,1),0) = 0 THEN RAISE EXCEPTION 'Escolha ao menos um pedido.'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_pedidos) x) <> array_length(p_pedidos,1) THEN RAISE EXCEPTION 'Pedido repetido na lista.'; END IF;
  IF p_criterio NOT IN ('unico','valor_pedido','manual') THEN RAISE EXCEPTION 'Critério inválido: %', p_criterio; END IF;
  IF p_criterio = 'unico' AND array_length(p_pedidos,1) <> 1 THEN RAISE EXCEPTION 'Critério único exige exatamente um pedido.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_pedidos) x WHERE NOT EXISTS (SELECT 1 FROM pedidos WHERE id = x AND cancelado_em IS NULL)) THEN
    RAISE EXCEPTION 'Pedido inexistente ou cancelado na lista.';
  END IF;

  SELECT array_agg(CASE WHEN p_criterio = 'valor_pedido' THEN coalesce(pd.valor_liquido,0) ELSE 1 END ORDER BY o.ord)
    INTO v_pesos FROM unnest(p_pedidos) WITH ORDINALITY o(id, ord) JOIN pedidos pd ON pd.id = o.id;
  v_vals := fn_corrida_ratear(c.valor_total, v_pesos);

  SELECT codigo, modal_codigo INTO v_exec, v_exec_modal FROM mesa_sp_executor
   WHERE transportadora_id = c.transportadora_id AND ativo ORDER BY ordem LIMIT 1;

  UPDATE transportadora_corrida SET classificacao = 'pedido', atualizado_em = now() WHERE id = c.id;
  FOR i IN 1..array_length(p_pedidos,1) LOOP
    INSERT INTO transportadora_corrida_pedido (corrida_id, pedido_id, valor_rateado, criterio, origem, criado_por)
    VALUES (c.id, p_pedidos[i], v_vals[i], p_criterio, p_origem, v_uid);

    SELECT id, id_externo, estagio, origem, canal INTO p FROM pedidos WHERE id = p_pedidos[i];
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
    VALUES (p.id, 'corrida_vinculada',
            'Corrida ' || coalesce(v_exec,'') || ' #' || c.codigo_externo || ' vinculada (R$ ' || to_char(v_vals[i],'FM999990.00') || ')',
            jsonb_build_object('executor', v_exec, 'referencia', '#' || c.codigo_externo, 'corrida_id', c.id,
                               'valor_rateado', v_vals[i], 'veiculo', c.veiculo, 'km', c.distancia_km, 'criterio', p_criterio),
            v_uid, false, 'humano', 'fn_corrida_vincular');

    IF c.status = 'concluida' AND v_exec IS NOT NULL AND public.fn_mesa_sp_parado_no_despacho(p.id) THEN
      BEGIN
        PERFORM public.fn_mesa_sp_despachar(p.id, v_exec_modal, '#' || c.codigo_externo, v_exec);
        v_despachados := v_despachados + 1;
      EXCEPTION WHEN OTHERS THEN
        v_avisos := v_avisos || (p.id_externo || ': não despachou pela corrida — ' || SQLERRM);
      END;
      SELECT id, id_externo, estagio, origem, canal INTO p FROM pedidos WHERE id = p_pedidos[i];
    END IF;

    IF c.status = 'concluida' AND p.estagio = 'em_transporte' THEN
      BEGIN
        IF p.origem = 'venda_direta' THEN
          PERFORM public.vd_registrar_entrega(p.id, coalesce(v_exec,'Corrida') || ' · corrida #' || c.codigo_externo,
                                              'Entrega confirmada pela corrida concluída no relatório');
          UPDATE pedidos SET entregue_em = coalesce(c.concluida_em, now()) WHERE id = p.id;
          v_entregues := v_entregues + 1;
        ELSIF p.canal = 'B2C' AND p.id_externo LIKE 'SHP-%' THEN
          PERFORM public.fn_b2c_declarar_entrega('#' || substr(p.id_externo, 5),
            'Corrida ' || coalesce(v_exec,'') || ' #' || c.codigo_externo || ' concluída', coalesce(c.concluida_em, now()));
          v_entregues := v_entregues + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_avisos := v_avisos || (p.id_externo || ': não registrou a entrega — ' || SQLERRM);
      END;
    END IF;

    IF public.fn_corrida_aplicar_datas(p.id) <> '{}'::jsonb THEN v_datas := v_datas + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'classificacao', 'pedido', 'valores', to_jsonb(v_vals),
                            'despachados', v_despachados, 'entregues', v_entregues, 'datas_corrigidas', v_datas,
                            'avisos', to_jsonb(v_avisos));
END $function$;

CREATE OR REPLACE FUNCTION public.fn_corrida_desvincular(p_corrida_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); c record; v_n int; v_peds uuid[]; v_pid uuid; v_ent_orig timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  SELECT * INTO c FROM transportadora_corrida WHERE id = p_corrida_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Corrida não encontrada.'; END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
  SELECT v.pedido_id, 'anotacao', 'Corrida #' || c.codigo_externo || ' desvinculada (entrega mantida)',
         jsonb_build_object('corrida_id', c.id, 'valor_rateado', v.valor_rateado), v_uid, false, 'humano', 'fn_corrida_desvincular'
    FROM transportadora_corrida_pedido v WHERE v.corrida_id = c.id;
  SELECT array_agg(pedido_id) INTO v_peds FROM transportadora_corrida_pedido WHERE corrida_id = c.id;
  DELETE FROM transportadora_corrida_pedido WHERE corrida_id = c.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE transportadora_corrida SET classificacao = 'a_classificar', atualizado_em = now() WHERE id = c.id;

  FOREACH v_pid IN ARRAY coalesce(v_peds, '{}'::uuid[]) LOOP
    IF EXISTS (SELECT 1 FROM transportadora_corrida_pedido cp JOIN transportadora_corrida x ON x.id = cp.corrida_id
                WHERE cp.pedido_id = v_pid AND x.status = 'concluida') THEN
      PERFORM public.fn_corrida_aplicar_datas(v_pid);
    ELSIF (SELECT despachado_fonte FROM pedidos WHERE id = v_pid) = 'corrida' THEN
      SELECT (e.metadata->'entregue_em'->>'de')::timestamptz INTO v_ent_orig FROM pedido_eventos e
       WHERE e.pedido_id = v_pid AND e.tipo_evento = 'alterado' AND e.metadata->>'acao' = 'datas_corrigidas_corrida'
         AND e.metadata ? 'entregue_em' ORDER BY e.criado_em LIMIT 1;
      UPDATE pedidos SET
        despachado_em = (SELECT max(criado_em) FROM pedido_eventos WHERE pedido_id = v_pid AND tipo_evento = 'mesa_despachado'),
        despachado_fonte = 'mesa_sp',
        entregue_em = coalesce(v_ent_orig, entregue_em)
       WHERE id = v_pid;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'removidos', v_n);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_corrida_sugestoes(p_importacao_id uuid)
 RETURNS TABLE(corrida_id uuid, codigo_externo text, criada_em timestamp with time zone, destino_endereco text, destino_cep text, valor_total numeric, sugestao text, motivo text, candidatos jsonb)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.tem_permissao('tela.logistica', auth.uid()) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  RETURN QUERY
  WITH cor AS (
    SELECT c.* FROM transportadora_corrida c
     WHERE (p_importacao_id IS NULL OR c.importacao_id = p_importacao_id)
       AND c.classificacao = 'a_classificar'
       AND NOT EXISTS (SELECT 1 FROM transportadora_corrida_pedido v WHERE v.corrida_id = c.id)
  ), cd AS (
    SELECT cor.id, min(d.nome) AS cd_nome FROM cor JOIN centro_distribuicao d
      ON d.cep IS NOT NULL AND regexp_replace(d.cep,'\D','','g') = cor.destino_cep
     AND (d.numero IS NULL OR cor.destino_endereco ~ ('(^|\D)' || d.numero || '(\D|$)'))
    GROUP BY cor.id
  ), ref AS (
    SELECT e.pedido_id AS rp, e.criado_em AS ref_em, false AS na_mesa
      FROM pedido_eventos e
     WHERE e.tipo_evento = 'mesa_despachado' AND upper(e.metadata->>'modal') = 'FRETE_FETELY'
    UNION ALL
    SELECT pm.id, (SELECT max(d.criado_em) FROM pedido_eventos d WHERE d.pedido_id = pm.id AND d.tipo_evento = 'mesa_documentos_ok'), true
      FROM pedidos pm
     WHERE pm.cancelado_em IS NULL AND pm.canal = 'B2C' AND pm.estagio = 'em_separacao'
       AND public.fn_mesa_sp_parado_no_despacho(pm.id)
  ), cand AS (
    SELECT cor.id, p.id AS pedido_id, p.id_externo, p.valor_liquido, max(r.ref_em) AS despachado_em, bool_or(r.na_mesa) AS na_mesa,
           EXISTS (SELECT 1 FROM transportadora_corrida_pedido v WHERE v.pedido_id = p.id) AS ja_vinculado
      FROM cor
      JOIN ref r ON (NOT r.na_mesa AND r.ref_em BETWEEN cor.criada_em - interval '3 days' AND cor.criada_em + interval '3 days')
                 OR (r.na_mesa AND r.ref_em BETWEEN cor.criada_em - interval '30 days' AND cor.criada_em + interval '1 day')
      JOIN pedidos p ON p.id = r.rp AND p.cancelado_em IS NULL
      CROSS JOIN LATERAL fn_pedido_endereco_cep_numero(p.id) en
     WHERE cor.destino_cep IS NOT NULL AND en.cep = cor.destino_cep AND en.numero IS NOT NULL
       AND cor.destino_endereco ~ ('(^|\D)' || regexp_replace(en.numero,'\W','','g') || '(\D|$)')
     GROUP BY cor.id, p.id, p.id_externo, p.valor_liquido
  ), agg AS (
    SELECT cand.id, jsonb_agg(jsonb_build_object('pedido_id', cand.pedido_id, 'id_externo', cand.id_externo,
             'valor_liquido', cand.valor_liquido, 'despachado_em', cand.despachado_em, 'ja_vinculado', cand.ja_vinculado,
             'na_mesa', cand.na_mesa) ORDER BY cand.despachado_em) AS lista,
           count(*) AS n, bool_or(cand.na_mesa) AS mesa
      FROM cand GROUP BY cand.id
  )
  SELECT cor.id, cor.codigo_externo, cor.criada_em, cor.destino_endereco, cor.destino_cep, cor.valor_total,
    CASE WHEN cd.id IS NOT NULL THEN 'a_classificar' WHEN agg.n IS NOT NULL THEN 'pedido' ELSE 'sem_candidato' END,
    CASE WHEN cd.id IS NOT NULL THEN 'Destino é ' || cd.cd_nome || ' (retorno/interna)'
         WHEN agg.n = 1 AND agg.mesa THEN 'CEP e número batem com 1 pedido parado no Despacho (sai pela corrida)'
         WHEN agg.n = 1 THEN 'CEP e número batem com 1 pedido despachado ±3 dias'
         WHEN agg.n > 1 THEN agg.n || ' pedidos no mesmo endereço: rateio por valor'
         WHEN cor.destino_cep IS NULL THEN 'Destino sem CEP no relatório'
         ELSE 'Nenhum pedido Frete Fetely com o mesmo CEP e número' END,
    CASE WHEN cd.id IS NOT NULL THEN '[]'::jsonb ELSE coalesce(agg.lista,'[]'::jsonb) END
  FROM cor LEFT JOIN cd ON cd.id = cor.id LEFT JOIN agg ON agg.id = cor.id
  ORDER BY cor.criada_em;
END $function$;

REVOKE ALL ON FUNCTION public.fn_trg_pedido_despachado_em() FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_mesa_sp_parado_no_despacho(uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_corrida_aplicar_datas(uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_corrida_vincular(uuid,uuid[],text,text,text), public.fn_corrida_desvincular(uuid), public.fn_corrida_sugestoes(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_corrida_vincular(uuid,uuid[],text,text,text), public.fn_corrida_desvincular(uuid), public.fn_corrida_sugestoes(uuid) TO authenticated, service_role;