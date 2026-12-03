SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.aplicar_haver_pedido(p_haver_id uuid, p_pedido_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_haver RECORD; v_pedido RECORD;
  v_valor_aplicar NUMERIC; v_saldo_novo NUMERIC;
  v_caso TEXT;
  v_operador UUID := auth.uid();
  v_dono RECORD;
  v_prov_n int := 0; v_prov_criada boolean := false;
  v_adiant_id uuid;
  v_restante numeric;
  v_portoes_cancelados int := 0;
BEGIN

  -- FASE 5 12/09/2026 — CONCESSAO-QUE-NAO-TRANCA-E-MENTIRA (acao.pedido_dinheiro, injetada em lote)
  IF auth.uid() IS NOT NULL AND NOT usuario_tem_acao('acao.pedido_dinheiro') THEN
    RAISE EXCEPTION 'Sem permissao (acao.pedido_dinheiro).  Concessao e feita no Console de Acesso.';
  END IF;
  SELECT * INTO v_haver FROM public.haver_cliente
  WHERE id = p_haver_id AND status IN ('disponivel','parcial') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Haver % nao disponivel', p_haver_id USING ERRCODE='22023'; END IF;

  SELECT * INTO v_pedido FROM public.pedidos WHERE id = p_pedido_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido % nao encontrado', p_pedido_id USING ERRCODE='02000'; END IF;

  IF v_pedido.parceiro_id IS DISTINCT FROM v_haver.parceiro_id THEN
    RAISE EXCEPTION 'Haver pertence a outro cliente - nao pode ser aplicado neste pedido'
      USING ERRCODE='22023';
  END IF;

  -- =================================================================
  -- GUARD ADIANTAMENTO-TEM-DESTINO (10/08/2026) - CORRIGIDO 31/08/2026
  -- ANTES: o bloco levantava excecao para TODO haver com origem='adiantamento'
  -- e nao tinha saida. Como `cancelar_pedido` (a UNICA ponte adiantamento->haver)
  -- cria o credito convertido justamente com origem='adiantamento', o proprio
  -- carimbo da conversao era o motivo da recusa. A segunda mensagem pedia
  -- "converta antes de aplicar" para um credito JA convertido - acao inexistente
  -- para um estado ja correto. Caso medido: haver 0ca879a3 (ARCHSTUDIO 360,
  -- R$ 1.655,26, origem PED-2013/01 cancelado) preso desde 31/08.
  -- AGORA: adiantamento nao mora em haver_cliente - mora em adiantamento_cliente.
  -- Logo, haver com origem='adiantamento' e pedido de origem CANCELADO ja E o
  -- credito livre; segue. So bloqueia quando o pedido de origem esta VIVO -
  -- ai sim o dinheiro tem dono e abate sozinho no faturamento.
  -- =================================================================
  IF v_haver.origem = 'adiantamento' AND v_haver.origem_pedido_id IS NOT NULL THEN
    SELECT id_externo, estagio INTO v_dono FROM public.pedidos WHERE id = v_haver.origem_pedido_id;
    IF coalesce(v_dono.estagio,'') <> 'cancelado' THEN
      RAISE EXCEPTION
        'Este valor nao e credito: e o adiantamento de R$ % do pedido % (dinheiro pago antes da NF). '
        'Ele abate a parcela mais proxima sozinho, no faturamento - nao precisa e nao deve ser aplicado a mao. '
        'Aplicar aqui faria o cliente ser cobrado duas vezes pela mesma parcela.',
        v_haver.saldo, coalesce(v_dono.id_externo, v_haver.origem_pedido_id::text)
        USING ERRCODE='P0001';
    END IF;
  END IF;

  -- 29/10/2026 HAVER-MULTIPLO: compara com o RESTANTE do pedido (ja descontadas aplicacoes anteriores), nao com o total.
  v_restante := v_pedido.valor_liquido - coalesce((SELECT sum(valor_aplicado) FROM public.haver_aplicacao WHERE pedido_id = p_pedido_id), 0);
  IF v_restante <= 0 THEN RAISE EXCEPTION 'Pedido já está coberto por crédito.' USING ERRCODE='22023'; END IF;

  IF v_haver.saldo >= v_restante THEN
    v_caso := 'haver_cobre_pedido';
    v_valor_aplicar := v_restante;
  ELSE
    v_caso := 'diferenca_a_cobrar';
    v_valor_aplicar := v_haver.saldo;
  END IF;
  v_saldo_novo := v_haver.saldo - v_valor_aplicar;

  -- Rastro da origem: o haver foi consumido. Permanece como prova de linhagem.
  INSERT INTO public.haver_aplicacao (haver_id, pedido_id, valor_aplicado, created_by)
  VALUES (p_haver_id, p_pedido_id, v_valor_aplicar, v_operador);

  UPDATE public.haver_cliente
  SET saldo = v_saldo_novo,
      status = CASE WHEN v_saldo_novo = 0 THEN 'aplicado' ELSE 'parcial' END,
      updated_at = now()
  WHERE id = p_haver_id;

  -- =================================================================
  -- CREDITO-VIRA-ADIANTAMENTO (10/08/2026) - SIMETRIA 13/08/2026
  -- O adiantamento vinculado ao pedido e o UNICO vinculo que a tela de
  -- cobranca e fn_pedido_tem_lastro (nivel L5v) sabem ler. `haver_aplicacao`
  -- e rastro de linhagem, nao vinculo financeiro.
  -- =================================================================
  INSERT INTO public.adiantamento_cliente (
    parceiro_id, pedido_id, origem, origem_haver_id, forma_pagamento,
    valor, saldo, status, recebido_em, descricao, created_by
  ) VALUES (
    v_pedido.parceiro_id, p_pedido_id, 'credito', p_haver_id, 'credito',
    v_valor_aplicar, v_valor_aplicar, 'disponivel', now(),
    CASE WHEN v_caso = 'haver_cobre_pedido'
         THEN 'Credito do cliente aplicado a este pedido (haver ' || p_haver_id || ')'
         ELSE 'Credito do cliente aplicado parcialmente a este pedido (haver ' || p_haver_id
              || ') - resta R$ ' || to_char(v_restante - v_valor_aplicar,'FM999999990.00') || ' a cobrar'
    END, v_operador
  ) RETURNING id INTO v_adiant_id;

  IF v_caso = 'haver_cobre_pedido' THEN
    -- CREDITO-COBRE-MATA-PORTAO (03/12/2026): credito cobre o pedido inteiro -> portao nao pago e obsoleto.
    -- Mesma mecanica de vd_editar_pedido. Link aberto fica marcado; safrapay-link-sync cancela no Safra.
    DELETE FROM public.provisao_recebimento
     WHERE pedido_id = p_pedido_id AND eh_portao AND status = 'prevista' AND pago_em IS NULL;
    UPDATE public.pedido_portao SET status = 'cancelado', updated_at = now()
     WHERE pedido_id = p_pedido_id AND status = 'provisorio';
    GET DIAGNOSTICS v_portoes_cancelados = ROW_COUNT;
    UPDATE public.pagamento_link SET erro = 'Credito do cliente cobriu o pedido - link sera cancelado no Safra'
     WHERE pedido_id = p_pedido_id AND status IN ('criando','aberto');
    SELECT count(*) INTO v_prov_n
      FROM public.provisao_recebimento
     WHERE pedido_id = p_pedido_id AND status = 'prevista';

    IF v_prov_n = 0 THEN
      INSERT INTO public.provisao_recebimento (
        pedido_id, numero_parcela, total_parcelas, valor, data_prevista,
        tipo_pagamento, eh_entrada, condicao_pagamento, status, created_by
      ) VALUES (
        p_pedido_id, 1, 1, v_valor_aplicar, CURRENT_DATE,
        'haver', false, 'Credito do cliente aplicado integralmente', 'prevista', v_operador
      );
      v_prov_criada := true;
    END IF;

    PERFORM public.fn_pedido_descer_apos_pagamento(
      p_pedido_id, 'Enviar ao Bling',
      'Credito aplicado integralmente - R$ ' || v_valor_aplicar::TEXT
    ); -- PAGAMENTO-E-FATO-ESTOQUE-DECIDE-O-DESTINO (10/11/2026)
  END IF;

  INSERT INTO public.pedido_eventos (pedido_id, tipo_evento, descricao, operador_id, automatico, metadata)
  VALUES (
    p_pedido_id, 'alterado',
    CASE v_caso
      WHEN 'haver_cobre_pedido' THEN 'Credito aplicado integralmente - R$ ' || v_valor_aplicar::TEXT
        || ' - virou adiantamento deste pedido; titulo nasce e ja e liquidado no faturamento'
      ELSE 'Credito de R$ ' || v_valor_aplicar::TEXT || ' aplicado como adiantamento deste pedido - resta R$ '
        || (v_restante - v_valor_aplicar)::TEXT || ' a cobrar (pedido permanece em '
        || v_pedido.estagio || ')'
    END,
    v_operador, false,
    jsonb_build_object(
      'haver_id', p_haver_id, 'valor_aplicado', v_valor_aplicar, 'caso', v_caso,
      'saldo_restante', v_saldo_novo,
      'adiantamento_id', v_adiant_id,
      'provisao_criada', v_prov_criada,
      'provisoes_preservadas', v_prov_n,
      'portoes_cancelados', v_portoes_cancelados
    )
  );

  RETURN json_build_object(
    'ok', true, 'caso', v_caso, 'valor_aplicado', v_valor_aplicar,
    'saldo_haver', v_saldo_novo, 'adiantamento_id', v_adiant_id,
    'provisao_criada', v_prov_criada,
    'diferenca', v_restante - v_valor_aplicar,
    'portoes_cancelados', v_portoes_cancelados
  );
END;
$function$;