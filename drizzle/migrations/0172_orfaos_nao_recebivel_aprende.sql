SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';

UPDATE public.movimentacao_classe SET saida_orfao = true WHERE codigo = 'movimento_interno';

CREATE OR REPLACE FUNCTION public.fn_orfao_padrao_previa(p_movimentacao_id uuid, p_padrao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
SET statement_timeout TO '25s'
AS $function$
DECLARE v_conta uuid; v_padrao text := upper(btrim(coalesce(p_padrao, ''))); v_resultado jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.usuario_tem_acao('acao.fin_conciliar') THEN
    RAISE EXCEPTION 'Sem permissao (acao.fin_conciliar). Concessao e feita no Console de Acesso.';
  END IF;
  IF length(v_padrao) < 6 OR length(regexp_replace(v_padrao, '[^[:alpha:]]', '', 'g')) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Texto da regra curto demais — use um trecho que identifique só esse tipo de lançamento.');
  END IF;
  SELECT conta_bancaria_id INTO v_conta FROM public.movimentacoes_bancarias WHERE id = p_movimentacao_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Movimentação não encontrada.'); END IF;
  WITH casam AS (
    SELECT m.* FROM public.movimentacoes_bancarias m
    WHERE m.conta_bancaria_id IS NOT DISTINCT FROM v_conta
      AND upper(m.descricao) LIKE '%' || v_padrao || '%'
  ), contagem AS (
    SELECT count(*) FILTER (WHERE classe IS NULL AND duplicada_de IS NULL)::int AS sem_classe,
      coalesce(sum(valor) FILTER (WHERE classe IS NULL AND duplicada_de IS NULL), 0) AS valor_total,
      count(*) FILTER (WHERE tipo = 'credito' AND (
        EXISTS (SELECT 1 FROM public.adiantamento_cliente a WHERE a.movimentacao_origem_id = casam.id)
        OR EXISTS (SELECT 1 FROM public.titulo_a_receber t WHERE t.movimentacao_baixa_id = casam.id)
        OR EXISTS (SELECT 1 FROM public.conta_cliente_lancamento l WHERE l.movimentacao_id = casam.id)
        OR EXISTS (SELECT 1 FROM public.haver_cliente h WHERE h.movimentacao_origem_id = casam.id)
        OR EXISTS (SELECT 1 FROM public.safrapay_liquidacao s WHERE s.movimentacao_id = casam.id)
        OR EXISTS (SELECT 1 FROM public.titulo_movimentacao_rateio r WHERE r.movimentacao_id = casam.id)
      ))::int AS com_dono
    FROM casam
  )
  SELECT jsonb_build_object('casam_sem_classe', sem_classe, 'valor_total', valor_total, 'casam_com_dono', com_dono)
    INTO v_resultado FROM contagem;
  RETURN v_resultado;
END $function$;
REVOKE ALL ON FUNCTION public.fn_orfao_padrao_previa(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orfao_padrao_previa(uuid,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_orfao_nao_recebivel(
  p_movimentacao_id uuid, p_classe text, p_motivo text,
  p_aprender boolean DEFAULT false, p_padrao text DEFAULT null
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
SET lock_timeout TO '3s'
SET statement_timeout TO '25s'
AS $function$
declare v_m record; v_dono text; v_nome text;
  v_padrao text := upper(btrim(coalesce(p_padrao, '')));
  v_previa jsonb; v_regra uuid; v_aplicadas int := 0;
begin
  -- Existing individual behavior, including all ownership guards, is preserved.
  if auth.uid() is not null and not usuario_tem_acao('acao.fin_conciliar') then
    raise exception 'Sem permissao (acao.fin_conciliar). Concessao e feita no Console de Acesso.';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then
    return jsonb_build_object('ok', false, 'erro', 'Informe o motivo (mínimo 5 caracteres).');
  end if;
  select nome into v_nome from movimentacao_classe where codigo = p_classe and ativo and saida_orfao;
  if not found then
    return jsonb_build_object('ok', false, 'erro', 'Classe não permitida para esta saída.');
  end if;
  select * into v_m from movimentacoes_bancarias where id = p_movimentacao_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'Movimentação não encontrada.'); end if;
  if v_m.tipo <> 'credito' or v_m.duplicada_de is not null or coalesce(v_m.conciliado,false) or v_m.classe is not null then
    return jsonb_build_object('ok', false, 'erro', 'Crédito indisponível (já conciliado, já classificado ou é cópia).');
  end if;
  select d into v_dono from (
    select 'adiantamento de pedido' d from adiantamento_cliente a where a.movimentacao_origem_id = p_movimentacao_id
    union all select 'liquidação Safrapay' from safrapay_liquidacao s where s.movimentacao_id = p_movimentacao_id
    union all select 'baixa de título' from titulo_a_receber t where t.movimentacao_baixa_id = p_movimentacao_id
    union all select 'rateio de título' from titulo_movimentacao_rateio r where r.movimentacao_id = p_movimentacao_id
    union all select 'haver de cliente' from haver_cliente h where h.movimentacao_origem_id = p_movimentacao_id
    union all select 'lançamento na conta do cliente' from conta_cliente_lancamento l where l.movimentacao_id = p_movimentacao_id
  ) x limit 1;
  if v_dono is not null then
    return jsonb_build_object('ok', false, 'erro', 'Este crédito já tem dono: ' || v_dono || '.');
  end if;

  IF coalesce(p_aprender, false) THEN
    IF length(v_padrao) < 6 OR length(regexp_replace(v_padrao, '[^[:alpha:]]', '', 'g')) < 4 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Texto da regra curto demais — use um trecho que identifique só esse tipo de lançamento.');
    END IF;
    IF upper(v_m.descricao) NOT LIKE '%' || v_padrao || '%' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'O texto da regra não está na descrição desta movimentação.');
    END IF;
    -- Lock this scoped set, never the entire rule engine or an unscoped backfill.
    PERFORM m.id FROM public.movimentacoes_bancarias m
      WHERE m.conta_bancaria_id IS NOT DISTINCT FROM v_m.conta_bancaria_id
        AND upper(m.descricao) LIKE '%' || v_padrao || '%' ORDER BY m.id FOR UPDATE;
    v_previa := public.fn_orfao_padrao_previa(p_movimentacao_id, v_padrao);
    IF (v_previa->>'ok') = 'false' THEN RETURN v_previa; END IF;
    IF (v_previa->>'casam_com_dono')::int > 0 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'Este texto casa com ' || (v_previa->>'casam_com_dono') || ' créditos que já têm dono — refine', 'casam_com_dono', (v_previa->>'casam_com_dono')::int);
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('regras_classificacao_extrato.ordem'));
    INSERT INTO public.regras_classificacao_extrato(
      campo_alvo, operador, padrao, classe_destino, conta_bancaria_id, ordem, ativo, tipo_meio_destino, descricao_regra
    ) VALUES (
      'descricao', 'contem', v_padrao, p_classe, v_m.conta_bancaria_id,
      (SELECT coalesce(max(ordem), 0) + 1 FROM public.regras_classificacao_extrato), true,
      CASE WHEN p_classe = 'movimento_interno' THEN 'rendimento' ELSE null END,
      'Aprendida em Órfãos: ' || btrim(p_motivo)
    ) RETURNING id INTO v_regra;
  END IF;

  update movimentacoes_bancarias
     set classe = p_classe, classe_definida_por = 'manual_p5',
         conciliado = true, conciliado_em = now(), conciliado_por = auth.uid(),
         inconsistencia_motivo = 'nao_recebivel: ' || btrim(p_motivo)
   where id = p_movimentacao_id;

  IF v_regra IS NOT NULL THEN
    UPDATE public.movimentacoes_bancarias m
      SET classe = p_classe, classe_definida_por = 'regra_p1', regra_aplicada_id = v_regra,
        tipo_meio = CASE WHEN p_classe = 'movimento_interno' THEN 'rendimento' ELSE m.tipo_meio END
      WHERE m.classe IS NULL AND m.duplicada_de IS NULL
        AND m.conta_bancaria_id IS NOT DISTINCT FROM v_m.conta_bancaria_id
        AND upper(m.descricao) LIKE '%' || v_padrao || '%';
    GET DIAGNOSTICS v_aplicadas = ROW_COUNT;
    RETURN jsonb_build_object('ok', true, 'classe', p_classe, 'classe_nome', v_nome, 'valor', v_m.valor, 'regra_id', v_regra, 'aplicadas', v_aplicadas);
  END IF;
  return jsonb_build_object('ok', true, 'classe', p_classe, 'classe_nome', v_nome, 'valor', v_m.valor);
end $function$;
REVOKE ALL ON FUNCTION public.fn_orfao_nao_recebivel(uuid,text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_orfao_nao_recebivel(uuid,text,text,boolean,text) TO authenticated, service_role;
-- The defaults preserve three-argument callers. One signature avoids ambiguous RPC dispatch.
DROP FUNCTION public.fn_orfao_nao_recebivel(uuid,text,text);
