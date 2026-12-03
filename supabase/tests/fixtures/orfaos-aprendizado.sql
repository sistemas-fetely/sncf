-- Minimal production-shaped tables; business RPCs below are verbatim production definitions.
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE anon;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION usuario_tem_acao(text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('test.permitido', true), '')::boolean, true) $$;
CREATE TABLE movimentacao_classe(codigo text PRIMARY KEY, nome text, ativo boolean, saida_orfao boolean);
CREATE TABLE movimentacoes_bancarias(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conta_bancaria_id uuid, data_transacao date DEFAULT current_date, descricao text, valor numeric, tipo text, classe text, duplicada_de uuid, conciliado boolean DEFAULT false, classe_definida_por text, regra_aplicada_id uuid, conciliado_em timestamptz, conciliado_por uuid, inconsistencia_motivo text, tipo_meio text, plano_contas_id uuid, centro_custo_id uuid, contraparte_nome text, contraparte_documento text);
CREATE TABLE regras_classificacao_extrato(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campo_alvo text, operador text, padrao text, classe_destino text, conta_bancaria_id uuid, ordem smallint, ativo boolean, tipo_meio_destino text, descricao_regra text, created_at timestamptz DEFAULT now(), valor_max_confirmado numeric, plano_contas_destino uuid, centro_custo_destino uuid);
CREATE TABLE adiantamento_cliente(id uuid DEFAULT gen_random_uuid(), movimentacao_origem_id uuid);
CREATE TABLE titulo_a_receber(id uuid DEFAULT gen_random_uuid(), movimentacao_baixa_id uuid);
CREATE TABLE conta_cliente_lancamento(id uuid DEFAULT gen_random_uuid(), movimentacao_id uuid);
CREATE TABLE haver_cliente(id uuid DEFAULT gen_random_uuid(), movimentacao_origem_id uuid);
CREATE TABLE safrapay_liquidacao(id uuid DEFAULT gen_random_uuid(), movimentacao_id uuid);
CREATE TABLE titulo_movimentacao_rateio(id uuid DEFAULT gen_random_uuid(), movimentacao_id uuid);
CREATE TABLE despesas(origem_porta text, data_competencia date, valor numeric, descricao text, fornecedor_nome text, fornecedor_cnpj text, plano_contas_id uuid, centro_custo_id uuid, natureza_investimento_id uuid, classificada_por text, classificada_em timestamptz, data_pagamento date, movimentacao_bancaria_id uuid);
CREATE UNIQUE INDEX despesa_movimento ON despesas(movimentacao_bancaria_id) WHERE origem_porta='extrato';
CREATE TABLE movimentacao_classe_despesa_dim(classe_codigo text, gera_despesa_por_regra boolean);
CREATE TABLE plano_contas(id uuid, natureza_investimento_default_id uuid);
INSERT INTO movimentacao_classe VALUES ('movimento_interno','Aplicação e Resgate',true,false),('aporte','Aporte',true,true);
CREATE OR REPLACE FUNCTION public.fn_orfao_nao_recebivel(p_movimentacao_id uuid, p_classe text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_m record; v_dono text; v_nome text;
begin
  -- ORFAOS v2 (11/11/2026) NAO-E-RECEBIVEL-SAI-DA-FILA: credito que nao e dinheiro de cliente
  -- recebe classe terminal (dimensao movimentacao_classe.saida_orfao) + motivo. Desfazivel.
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
  update movimentacoes_bancarias
     set classe = p_classe, classe_definida_por = 'manual_p5',
         conciliado = true, conciliado_em = now(), conciliado_por = auth.uid(),
         inconsistencia_motivo = 'nao_recebivel: ' || btrim(p_motivo)
   where id = p_movimentacao_id;
  return jsonb_build_object('ok', true, 'classe', p_classe, 'classe_nome', v_nome, 'valor', v_m.valor);
end $function$;

CREATE OR REPLACE FUNCTION public.fn_orfao_nao_recebivel_desfazer(p_movimentacao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_m record;
begin
  if auth.uid() is not null and not usuario_tem_acao('acao.fin_conciliar') then
    raise exception 'Sem permissao (acao.fin_conciliar). Concessao e feita no Console de Acesso.';
  end if;
  select * into v_m from movimentacoes_bancarias where id = p_movimentacao_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'Movimentação não encontrada.'); end if;
  if coalesce(v_m.classe_definida_por,'') <> 'manual_p5' or coalesce(v_m.inconsistencia_motivo,'') not like 'nao_recebivel:%' then
    return jsonb_build_object('ok', false, 'erro', 'Este crédito não saiu da fila por "Não é recebível".');
  end if;
  update movimentacoes_bancarias
     set classe = null, classe_definida_por = null, conciliado = false, conciliado_em = null,
         conciliado_por = null, inconsistencia_motivo = null
   where id = p_movimentacao_id;
  return jsonb_build_object('ok', true, 'valor', v_m.valor);
end $function$;

CREATE OR REPLACE FUNCTION public.fn_regras_aplicar()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_classificadas int := 0;
  v_ids uuid[];
  v_despesas int := 0;
BEGIN

  -- FASE 5 12/09/2026 — CONCESSAO-QUE-NAO-TRANCA-E-MENTIRA (acao.fin_conciliar, lote Financas)
  IF auth.uid() IS NOT NULL AND NOT usuario_tem_acao('acao.fin_conciliar') THEN
    RAISE EXCEPTION 'Sem permissao (acao.fin_conciliar). Concessao e feita no Console de Acesso.';
  END IF;
  WITH regras AS (
    SELECT * FROM regras_classificacao_extrato WHERE ativo = true
  ),
  candidatas AS (
    SELECT m.id AS mov_id,
      (SELECT r.id FROM regras r
       WHERE (r.conta_bancaria_id IS NULL OR r.conta_bancaria_id = m.conta_bancaria_id)
         AND (r.valor_max_confirmado IS NULL OR abs(m.valor) <= 3 * r.valor_max_confirmado)
         AND (
           CASE r.campo_alvo
             WHEN 'descricao' THEN
               CASE r.operador
                 WHEN 'contem'     THEN upper(coalesce(m.descricao,'')) LIKE '%' || upper(r.padrao) || '%'
                 WHEN 'comeca_com' THEN upper(coalesce(m.descricao,'')) LIKE upper(r.padrao) || '%'
                 WHEN 'igual'      THEN upper(coalesce(m.descricao,'')) = upper(r.padrao)
                 WHEN 'regex'      THEN coalesce(m.descricao,'') ~* r.padrao
               END
             WHEN 'contraparte_documento' THEN
               CASE r.operador
                 WHEN 'contem'     THEN coalesce(m.contraparte_documento,'') LIKE '%' || r.padrao || '%'
                 WHEN 'comeca_com' THEN coalesce(m.contraparte_documento,'') LIKE r.padrao || '%'
                 WHEN 'igual'      THEN regexp_replace(coalesce(m.contraparte_documento,''), '\D', '', 'g') = r.padrao
                 WHEN 'regex'      THEN coalesce(m.contraparte_documento,'') ~* r.padrao
               END
             WHEN 'contraparte_nome' THEN
               CASE r.operador
                 WHEN 'contem'     THEN upper(coalesce(m.contraparte_nome,'')) LIKE '%' || upper(r.padrao) || '%'
                 WHEN 'comeca_com' THEN upper(coalesce(m.contraparte_nome,'')) LIKE upper(r.padrao) || '%'
                 WHEN 'igual'      THEN upper(coalesce(m.contraparte_nome,'')) = upper(r.padrao)
                 WHEN 'regex'      THEN coalesce(m.contraparte_nome,'') ~* r.padrao
               END
           END
         )
       ORDER BY r.ordem ASC, r.created_at ASC
       LIMIT 1) AS regra_id
    FROM movimentacoes_bancarias m
    WHERE m.classe IS NULL
  ),
  upd AS (
  UPDATE movimentacoes_bancarias m
  SET classe = r.classe_destino,
      classe_definida_por = 'regra_p1',
      regra_aplicada_id = r.id,
      tipo_meio = COALESCE(r.tipo_meio_destino, m.tipo_meio),
      plano_contas_id = COALESCE(m.plano_contas_id, r.plano_contas_destino),
      centro_custo_id = COALESCE(m.centro_custo_id, r.centro_custo_destino)
  FROM candidatas c
  JOIN regras_classificacao_extrato r ON r.id = c.regra_id
  WHERE m.id = c.mov_id
    AND c.regra_id IS NOT NULL
  RETURNING m.id)
  SELECT coalesce(array_agg(id), '{}') INTO v_ids FROM upd;
  v_classificadas := cardinality(v_ids);

  -- 12/11/2026: regra com conta, em classe declarada em movimentacao_classe_despesa_dim, faz a DESPESA
  -- nascer junto (antes só o botão manual criava; o débito saía da fila sem chegar à DRE).
  WITH novas AS (
    INSERT INTO despesas
      (origem_porta, data_competencia, valor, descricao, fornecedor_nome, fornecedor_cnpj,
       plano_contas_id, centro_custo_id, natureza_investimento_id,
       classificada_por, classificada_em, data_pagamento, movimentacao_bancaria_id)
    SELECT 'extrato', m.data_transacao, abs(m.valor),
           COALESCE(NULLIF(trim(m.descricao),''), 'Débito bancário'), m.contraparte_nome,
           regexp_replace(COALESCE(m.contraparte_documento,''), '\D', '', 'g'),
           m.plano_contas_id, m.centro_custo_id, p.natureza_investimento_default_id,
           'regra', now(), m.data_transacao, m.id
      FROM movimentacoes_bancarias m
      JOIN movimentacao_classe_despesa_dim k ON k.classe_codigo = m.classe AND k.gera_despesa_por_regra
      JOIN plano_contas p ON p.id = m.plano_contas_id
     WHERE m.id = ANY(v_ids) AND m.tipo = 'debito' AND m.duplicada_de IS NULL AND m.valor <> 0
    ON CONFLICT (movimentacao_bancaria_id) WHERE origem_porta = 'extrato' DO NOTHING
    RETURNING movimentacao_bancaria_id)
  UPDATE movimentacoes_bancarias m SET conciliado = true, conciliado_em = now()
    FROM novas WHERE m.id = novas.movimentacao_bancaria_id;
  GET DIAGNOSTICS v_despesas = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'classificadas', v_classificadas, 'despesas_criadas', v_despesas, 'executado_em', now());
END;
$function$;
