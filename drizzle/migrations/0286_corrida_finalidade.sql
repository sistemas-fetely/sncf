SET LOCAL lock_timeout = '3s';
-- CORRIDA-FINALIDADE (10/12/2026, Flávio): o vínculo da corrida diz se ela é Entrega ou Troca/reenvio.
-- Entrega: corrige datas de despacho/entrega e conta como frete normal.
-- Troca: só custo, marcado como evento (fora do frete normal e da comparação com a tabela Frete Fetely); datas não mudam.

ALTER TABLE public.transportadora_corrida_pedido
  ADD COLUMN IF NOT EXISTS finalidade text NOT NULL DEFAULT 'entrega';
ALTER TABLE public.transportadora_corrida_pedido DROP CONSTRAINT IF EXISTS transportadora_corrida_pedido_finalidade_chk;
ALTER TABLE public.transportadora_corrida_pedido
  ADD CONSTRAINT transportadora_corrida_pedido_finalidade_chk CHECK (finalidade IN ('entrega','troca'));
COMMENT ON COLUMN public.transportadora_corrida_pedido.finalidade IS 'entrega | troca (troca/reenvio: só custo, não mexe nas datas do pedido)';

CREATE OR REPLACE FUNCTION public.fn_corrida_finalidade_sugerida(p_pedido_id uuid, p_corrida_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_modal text; v_nome text; v_outra text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.tem_permissao('tela.logistica', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501';
  END IF;
  SELECT '#' || c.codigo_externo INTO v_outra
    FROM transportadora_corrida_pedido v JOIN transportadora_corrida c ON c.id = v.corrida_id
   WHERE v.pedido_id = p_pedido_id AND v.finalidade = 'entrega' AND v.corrida_id IS DISTINCT FROM p_corrida_id
   ORDER BY c.criada_em LIMIT 1;
  IF v_outra IS NOT NULL THEN
    RETURN jsonb_build_object('finalidade', 'troca', 'motivo', 'Pedido já tem a corrida de entrega ' || v_outra);
  END IF;
  IF public.fn_mesa_sp_parado_no_despacho(p_pedido_id) THEN
    RETURN jsonb_build_object('finalidade', 'entrega', 'motivo', 'Pedido parado no Despacho');
  END IF;
  SELECT upper(e.metadata->>'modal') INTO v_modal FROM pedido_eventos e
   WHERE e.pedido_id = p_pedido_id AND e.tipo_evento = 'mesa_despachado' ORDER BY e.criado_em DESC LIMIT 1;
  IF v_modal IS NOT NULL AND v_modal <> 'FRETE_FETELY' THEN
    SELECT nome INTO v_nome FROM b2c_modal_entrega WHERE upper(codigo) = v_modal;
    RETURN jsonb_build_object('finalidade', 'troca', 'motivo', 'Pedido saiu por ' || coalesce(v_nome, v_modal));
  END IF;
  RETURN jsonb_build_object('finalidade', 'entrega', 'motivo', 'Entrega do pedido');
END $function$;

CREATE OR REPLACE FUNCTION public.fn_corrida_aplicar_datas(p_pedido_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_desp timestamptz; v_ent timestamptz; v_cods text; p record; v_mud jsonb := '{}'::jsonb;
BEGIN
  SELECT min(coalesce(c.coleta_em, c.criada_em)), max(c.concluida_em),
         string_agg('#' || c.codigo_externo, ', ' ORDER BY c.criada_em)
    INTO v_desp, v_ent, v_cods
    FROM transportadora_corrida_pedido cp JOIN transportadora_corrida c ON c.id = cp.corrida_id
   WHERE cp.pedido_id = p_pedido_id AND c.status = 'concluida' AND cp.finalidade = 'entrega';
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

DROP FUNCTION IF EXISTS public.fn_corrida_vincular(uuid, uuid[], text, text, text);
CREATE OR REPLACE FUNCTION public.fn_corrida_vincular(p_corrida_id uuid, p_pedidos uuid[], p_criterio text, p_classificacao text,
                                                      p_origem text DEFAULT 'manual'::text, p_finalidade text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
-- 10/12/2026 CORRIDA-FECHA-DESPACHO: pedido parado em Despacho sai pela corrida; datas = corrida (fn_corrida_aplicar_datas).
-- 10/12/2026 CORRIDA-FINALIDADE: Entrega x Troca/reenvio. Troca só leva custo (evento), não despacha, não entrega, não mexe em data.
DECLARE v_uid uuid := auth.uid(); c record; v_pesos numeric[]; v_vals numeric[]; i int; p record;
        v_entregues int := 0; v_despachados int := 0; v_datas int := 0; v_trocas int := 0; v_avisos text[] := '{}';
        v_exec text; v_exec_modal text; v_fin text;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão para vincular corridas.' USING ERRCODE='42501'; END IF;
  IF p_classificacao NOT IN ('pedido','interna','a_classificar') THEN RAISE EXCEPTION 'Classificação inválida: %', p_classificacao; END IF;
  IF p_origem NOT IN ('auto','manual') THEN RAISE EXCEPTION 'Origem inválida: %', p_origem; END IF;
  IF p_finalidade IS NOT NULL AND p_finalidade NOT IN ('entrega','troca') THEN RAISE EXCEPTION 'Finalidade inválida: %', p_finalidade; END IF;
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
    v_fin := coalesce(p_finalidade, public.fn_corrida_finalidade_sugerida(p_pedidos[i], c.id)->>'finalidade', 'entrega');
    INSERT INTO transportadora_corrida_pedido (corrida_id, pedido_id, valor_rateado, criterio, origem, criado_por, finalidade)
    VALUES (c.id, p_pedidos[i], v_vals[i], p_criterio, p_origem, v_uid, v_fin);

    SELECT id, id_externo, estagio, origem, canal INTO p FROM pedidos WHERE id = p_pedidos[i];
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
    VALUES (p.id, 'corrida_vinculada',
            'Corrida ' || coalesce(v_exec,'') || ' #' || c.codigo_externo
              || CASE WHEN v_fin = 'troca' THEN ' (troca/reenvio)' ELSE '' END
              || ' vinculada (R$ ' || to_char(v_vals[i],'FM999990.00') || ')',
            jsonb_build_object('executor', v_exec, 'referencia', '#' || c.codigo_externo, 'corrida_id', c.id, 'finalidade', v_fin,
                               'valor_rateado', v_vals[i], 'veiculo', c.veiculo, 'km', c.distancia_km, 'criterio', p_criterio),
            v_uid, false, 'humano', 'fn_corrida_vincular');

    IF v_fin = 'troca' THEN
      v_trocas := v_trocas + 1;
      CONTINUE;
    END IF;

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
                            'trocas', v_trocas, 'avisos', to_jsonb(v_avisos));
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
         jsonb_build_object('corrida_id', c.id, 'valor_rateado', v.valor_rateado, 'finalidade', v.finalidade), v_uid, false, 'humano', 'fn_corrida_desvincular'
    FROM transportadora_corrida_pedido v WHERE v.corrida_id = c.id;
  SELECT array_agg(pedido_id) INTO v_peds FROM transportadora_corrida_pedido WHERE corrida_id = c.id;
  DELETE FROM transportadora_corrida_pedido WHERE corrida_id = c.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE transportadora_corrida SET classificacao = 'a_classificar', atualizado_em = now() WHERE id = c.id;

  FOREACH v_pid IN ARRAY coalesce(v_peds, '{}'::uuid[]) LOOP
    IF EXISTS (SELECT 1 FROM transportadora_corrida_pedido cp JOIN transportadora_corrida x ON x.id = cp.corrida_id
                WHERE cp.pedido_id = v_pid AND x.status = 'concluida' AND cp.finalidade = 'entrega') THEN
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
             'na_mesa', cand.na_mesa,
             'finalidade_sugerida', public.fn_corrida_finalidade_sugerida(cand.pedido_id, cand.id)->>'finalidade',
             'finalidade_motivo', public.fn_corrida_finalidade_sugerida(cand.pedido_id, cand.id)->>'motivo')
             ORDER BY cand.despachado_em) AS lista,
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

CREATE OR REPLACE VIEW public.vw_fato_frete WITH (security_invoker = true) AS
 SELECT 'transp'::text AS fonte,
    tf.id AS fonte_id,
    tf.transportadora_id,
    dv.id AS documento_venda_id,
    COALESCE(dv.canal, tf.canal) AS canal,
    (tf.data_frete)::date AS data_evento,
    tf.frete_total AS custo_frete,
    tf.destinatario_uf AS uf_destino,
    tf.destinatario_cidade AS municipio_destino,
    tf.rastreio_codigo AS rastreio,
    tf.cte_numero AS documento_ref,
    NULL::text AS canal_contratacao,
    NULL::uuid AS pedido_id,
    NULL::text AS finalidade
   FROM (transp_fretes tf
     LEFT JOIN documentos_venda dv ON ((dv.ref_pedido_id = tf.pedido_id)))
UNION ALL
 SELECT 'postagem'::text AS fonte,
    cl.id AS fonte_id,
    cc.transportadora_id,
    dv.id AS documento_venda_id,
    COALESCE(dv.canal, lower(pp.canal), 'b2c'::text) AS canal,
    cl.data_postagem AS data_evento,
    cl.valor_servico AS custo_frete,
    COALESCE(NULLIF(upper(btrim(cl.uf_destino)), ''::text), fn_uf_por_cep(cl.cep_destino)) AS uf_destino,
    cl.municipio_destino,
    cl.etiqueta AS rastreio,
    cl.numero_documento AS documento_ref,
    cc.rotulo AS canal_contratacao,
    NULL::uuid AS pedido_id,
    NULL::text AS finalidade
   FROM (((((correios_lancamentos cl
     LEFT JOIN frete_canal_contratacao cc ON ((cc.ativo AND (lower(cc.codigo) = lower(btrim(cl.empresa_frete))))))
     LEFT JOIN shopify_pedidos sp ON ((upper(btrim(sp.tracking_number)) = upper(btrim(cl.etiqueta)))))
     LEFT JOIN documentos_venda dv ON ((dv.ref_shopify_id = sp.shopify_id)))
     LEFT JOIN pedido_rastreamento prr ON ((upper(prr.codigo_rastreio) = upper(btrim(cl.etiqueta)))))
     LEFT JOIN pedidos pp ON ((pp.id = prr.pedido_id)))
UNION ALL
 SELECT 'corrida'::text AS fonte,
    c.id AS fonte_id,
    c.transportadora_id,
    NULL::uuid AS documento_venda_id,
    COALESCE(lower(pd.canal), 'b2c'::text) AS canal,
    ((COALESCE(c.concluida_em, c.cancelada_em, c.criada_em) AT TIME ZONE 'America/Sao_Paulo'::text))::date AS data_evento,
    COALESCE(v.valor_rateado, c.valor_total) AS custo_frete,
    fn_uf_por_cep(c.destino_cep) AS uf_destino,
    c.cidade AS municipio_destino,
    NULL::text AS rastreio,
    c.codigo_externo AS documento_ref,
    c.veiculo AS canal_contratacao,
    v.pedido_id,
    v.finalidade
   FROM ((transportadora_corrida c
     LEFT JOIN transportadora_corrida_pedido v ON ((v.corrida_id = c.id)))
     LEFT JOIN pedidos pd ON ((pd.id = v.pedido_id)))
  WHERE (c.valor_total > (0)::numeric);

CREATE OR REPLACE VIEW public.vw_pedido_frete_real WITH (security_invoker = true) AS
 WITH m AS (
         SELECT COALESCE(dv.ref_pedido_id, pr.pedido_id, f.pedido_id) AS pedido_id,
            f.fonte,
            f.custo_frete,
            ((COALESCE(tf.tipo_frete, 'Normal'::text) <> 'Normal'::text) OR (COALESCE(f.finalidade, ''::text) = 'troca'::text)) AS evento
           FROM (((vw_fato_frete f
             LEFT JOIN documentos_venda dv ON ((dv.id = f.documento_venda_id)))
             LEFT JOIN pedido_rastreamento pr ON (((f.rastreio IS NOT NULL) AND (upper(pr.codigo_rastreio) = upper(f.rastreio)))))
             LEFT JOIN transp_fretes tf ON (((f.fonte = 'transp'::text) AND (tf.id = f.fonte_id))))
        ), c AS (
         SELECT m.pedido_id,
            sum(m.custo_frete) AS custo,
            count(*) AS n_docs,
            string_agg(DISTINCT m.fonte, ','::text) AS fonte,
            sum(m.custo_frete) FILTER (WHERE (NOT m.evento)) AS custo_normal,
            sum(m.custo_frete) FILTER (WHERE m.evento) AS custo_eventos
           FROM m
          WHERE (m.pedido_id IS NOT NULL)
          GROUP BY m.pedido_id
        )
 SELECT p.id AS pedido_id,
    p.id_externo,
    p.canal,
    p.transportadora_id,
    p.valor_frete AS frete_cobrado,
    p.estimativa_frete_valor AS frete_estimado,
    (p.estimativa_frete_json ->> 'origem_cotacao'::text) AS estimativa_origem,
    ((p.estimativa_frete_json IS NOT NULL) AND (NOT (p.estimativa_frete_json ? 'erro'::text)) AND (COALESCE((p.estimativa_frete_json ->> 'transportadora_id'::text), (p.transportadora_id)::text) = (p.transportadora_id)::text)) AS estimativa_comparavel,
    c.custo AS custo_real,
    c.fonte AS custo_fonte,
    c.n_docs AS custo_docs,
    (p.valor_frete - c.custo) AS margem_frete,
    (p.estimativa_frete_valor - c.custo_normal) AS desvio_estimativa,
    c.custo_normal,
    c.custo_eventos
   FROM (pedidos p
     LEFT JOIN c ON ((c.pedido_id = p.id)))
  WHERE (p.estagio <> 'cancelado'::text);

CREATE OR REPLACE VIEW public.vw_corrida_custo_faixa WITH (security_invoker = true) AS
 WITH b AS (
         SELECT c.transportadora_id,
            (date_trunc('month'::text, (c.criada_em AT TIME ZONE 'America/Sao_Paulo'::text)))::date AS mes,
            c.id AS corrida_id,
            c.distancia_km,
            v.valor_rateado,
            p.valor_frete,
            en.cep,
            f.faixa,
            f.preco
           FROM ((((transportadora_corrida_pedido v
             JOIN transportadora_corrida c ON ((c.id = v.corrida_id)))
             JOIN pedidos p ON ((p.id = v.pedido_id)))
             CROSS JOIN LATERAL fn_pedido_endereco_cep_numero(p.id) en(cep, numero))
             LEFT JOIN LATERAL ( SELECT t.faixa,
                    t.preco
                   FROM frete_vd_tabela t
                  WHERE (t.ativo AND (t.modalidade = 'frete_fetely'::text) AND (en.cep ~ '^\d{8}$'::text) AND (((en.cep)::integer >= t.cep_ini) AND ((en.cep)::integer <= t.cep_fim)))
                  ORDER BY t.ordem, (t.cep_fim - t.cep_ini)
                 LIMIT 1) f ON (true))
          WHERE (v.finalidade = 'entrega'::text)
        )
 SELECT transportadora_id,
    mes,
    COALESCE(faixa, 'Fora da tabela'::text) AS faixa,
    preco AS preco_tabela,
    count(DISTINCT corrida_id) AS corridas,
    count(*) AS pedidos,
    round(avg(valor_rateado), 2) AS custo_medio,
    round(avg(distancia_km), 2) AS km_medio,
    round(avg(valor_frete), 2) AS frete_cobrado_medio,
    round((avg(valor_frete) - avg(valor_rateado)), 2) AS diferenca
   FROM b
  GROUP BY transportadora_id, mes, COALESCE(faixa, 'Fora da tabela'::text), preco;

REVOKE ALL ON FUNCTION public.fn_corrida_finalidade_sugerida(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_corrida_finalidade_sugerida(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_corrida_vincular(uuid,uuid[],text,text,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_corrida_vincular(uuid,uuid[],text,text,text,text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_corrida_aplicar_datas(uuid) FROM public, anon, authenticated;