SET LOCAL lock_timeout = '3s';

-- Decisao pura da janela a partir dos fatos do pedido (testavel sem pedido real).
-- p_fatos: {id_externo, pedido_id, regra, estagio, pago, cancelado, devolucao_ativa, nf, xpm, separacao_iniciada}
CREATE OR REPLACE FUNCTION public.fn_vd_janela_decidir(p_fatos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_sit text; v_bloq text; v_campos jsonb := '{}'::jsonb; r record; v_motivo text; v_est text := p_fatos->>'estagio';
BEGIN
  v_sit := CASE
    WHEN p_fatos->>'regra' IN ('bonificacao','conta_corrente_socio') THEN 'sem_cobranca'
    WHEN coalesce((p_fatos->>'pago')::boolean, false) OR v_est NOT IN ('aguardando_pagamento','cobranca') THEN 'pago'
    ELSE 'aguardando' END;
  v_bloq := CASE
    WHEN coalesce((p_fatos->>'cancelado')::boolean, false) THEN 'Pedido cancelado.'
    WHEN coalesce((p_fatos->>'devolucao_ativa')::boolean, false) THEN 'Reembolso/devolução em andamento.'
    WHEN coalesce((p_fatos->>'nf')::boolean, false) THEN 'NF de saída já emitida — alteração só por cancelamento ou devolução.'
    WHEN coalesce((p_fatos->>'xpm')::boolean, false) THEN 'Pedido já foi para a XPM.'
    WHEN coalesce((p_fatos->>'separacao_iniciada')::boolean, false) THEN 'Separação já iniciada na Mesa SP.'
    WHEN v_est NOT IN ('aguardando_pagamento','cobranca','pre_faturamento','pre_separacao') THEN 'Pedido em ' || v_est || ' — fora da janela de edição.'
    END;
  FOR r IN SELECT campo, permitido, regra_valor, rotulo FROM vd_edicao_campo WHERE situacao_pagamento = v_sit AND ativo ORDER BY campo LOOP
    v_motivo := CASE
      WHEN v_bloq IS NOT NULL THEN v_bloq
      WHEN NOT r.permitido AND v_sit = 'pago' THEN 'Pedido pago: ' || lower(r.rotulo) || ' não muda (exige estorno).'
      WHEN NOT r.permitido AND v_sit = 'sem_cobranca' THEN 'Pedido sem cobrança (bonificação/sócio): ' || lower(r.rotulo) || ' não se aplica.'
      WHEN NOT r.permitido THEN r.rotulo || ': edição não permitida.'
      END;
    v_campos := v_campos || jsonb_build_object(r.campo, jsonb_build_object(
      'pode', v_bloq IS NULL AND r.permitido, 'motivo', v_motivo, 'regra_valor', r.regra_valor, 'rotulo', r.rotulo));
  END LOOP;
  RETURN jsonb_build_object('pedido_id', p_fatos->'pedido_id', 'id_externo', p_fatos->>'id_externo', 'janela_aberta', v_bloq IS NULL,
    'motivo_bloqueio', v_bloq, 'situacao_pagamento', v_sit, 'campos', v_campos);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao(p_pedido_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: fonte unica da janela de edicao (SNCF e FOP). Le os fatos e decide em fn_vd_janela_decidir.
DECLARE v record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_gestao', auth.uid())
                                     OR public.tem_permissao('tela.venda_direta_novo', auth.uid())) THEN
    RAISE EXCEPTION 'Sem permissao para pedidos do Site SP.' USING ERRCODE = '42501'; END IF;
  SELECT p.id, p.id_externo, p.origem, p.estagio, p.cancelado_em, p.nf_numero, p.xpm_enviado_em, p.xpm_expedicao_codigo, p.regra_pagamento_id
    INTO v FROM pedidos p WHERE p.id = p_pedido_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.' USING ERRCODE = 'P0002'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Janela de edicao so vale para Pedidos Site SP.' USING ERRCODE = '22023'; END IF;
  RETURN public.fn_vd_janela_decidir(jsonb_build_object(
    'pedido_id', v.id, 'id_externo', v.id_externo, 'estagio', v.estagio,
    'regra', (SELECT codigo FROM regras_pagamento_pedido WHERE id = v.regra_pagamento_id),
    'pago', EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL),
    'cancelado', v.cancelado_em IS NOT NULL,
    'devolucao_ativa', EXISTS (SELECT 1 FROM vd_devolucao WHERE pedido_id = v.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou')),
    'nf', v.nf_numero IS NOT NULL OR EXISTS (SELECT 1 FROM nfs_emitidas n WHERE n.pedido_venda_id = v.id AND n.tipo = 'saida'
                                              AND coalesce(n.situacao,'') NOT IN ('cancelada','denegada','rejeitada')),
    'xpm', v.xpm_expedicao_codigo IS NOT NULL OR v.xpm_enviado_em IS NOT NULL,
    'separacao_iniciada', EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v.id AND tipo_evento = 'mesa_separacao_iniciada')));
END $function$;

-- D1 (Flavio): pedido pago nao muda de total na etapa 1.
CREATE OR REPLACE FUNCTION public.fn_vd_edicao_exigir_total(p_situacao text, p_total_antes numeric, p_total_novo numeric)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF p_situacao = 'pago' AND round(coalesce(p_total_novo,0), 2) <> round(coalesce(p_total_antes,0), 2) THEN
    RAISE EXCEPTION 'Pedido pago: mudança de valor fica para a etapa 2 (diferença de pagamento). Ajuste sem mudar o total ou cancele o pedido.' USING ERRCODE = '22023';
  END IF;
END $function$;

DO $mig$
DECLARE d text; a text := '    IF v_sit = ''pago'' AND round(v_total, 2) <> round(v.valor_liquido, 2) THEN
      RAISE EXCEPTION ''Pedido pago: mudança de valor fica para a etapa 2 (diferença de pagamento). Ajuste sem mudar o total ou cancele o pedido.'' USING ERRCODE = ''22023''; END IF;
';
BEGIN
  d := pg_get_functiondef('public.vd_editar_pedido'::regproc);
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'Trava D1 nao encontrada em vd_editar_pedido.'; END IF;
  d := replace(d, a, '    PERFORM public.fn_vd_edicao_exigir_total(v_sit, v.valor_liquido, v_total);
');
  EXECUTE d;
END $mig$;

REVOKE ALL ON FUNCTION public.fn_vd_janela_decidir(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_janela_decidir(jsonb) TO authenticated, service_role;