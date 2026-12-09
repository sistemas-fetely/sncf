SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE d text;
BEGIN
  SELECT pg_get_functiondef('public.registrar_retorno_devolucao(uuid,jsonb,text,text,text,timestamptz)'::regprocedure) INTO d;
  IF position($a$r->>'condicao','')),''), 'quarentena');$a$ IN d)=0
     OR position($a$IF v_vend THEN
      RAISE EXCEPTION 'Retorno nao entra em condicao vendavel (%). Registre em quarentena, avarias ou nao conforme; a liberacao para venda e feita na fila de Quarentena.', v_cond;
    END IF;$a$ IN d)=0
     OR position($a$||'. Liberacao para venda na fila de Quarentena.'$a$ IN d)=0
     OR position($a$||' un. Liberacao para venda na fila de Quarentena.'$a$ IN d)=0 THEN
    RAISE EXCEPTION 'registrar_retorno_devolucao: âncora não encontrada';
  END IF;
  d := replace(d, $a$r->>'condicao','')),''), 'quarentena');$a$, $a$r->>'condicao','')),''), 'sadio');
    -- ELIMINAR-QUARENTENA (09/12/2026): íntegro entra direto como sadio.
    IF v_cond = 'quarentena' THEN v_cond := 'sadio'; END IF;$a$);
  d := replace(d, $a$IF v_vend THEN
      RAISE EXCEPTION 'Retorno nao entra em condicao vendavel (%). Registre em quarentena, avarias ou nao conforme; a liberacao para venda e feita na fila de Quarentena.', v_cond;
    END IF;$a$, $a$IF v_cond NOT IN ('sadio','avarias','nao_conforme') THEN
      RAISE EXCEPTION 'Retorno aceita sadio, avarias ou nao conforme (recebido: %).', v_cond;
    END IF;$a$);
  d := replace(d, $a$||'. Liberacao para venda na fila de Quarentena.'$a$, $a$||'.'$a$);
  d := replace(d, $a$||' un. Liberacao para venda na fila de Quarentena.'$a$, $a$||' un.'$a$);
  EXECUTE d;

  SELECT pg_get_functiondef('public.fn_termo_rotear_devolucao(uuid)'::regprocedure) INTO d;
  IF position($a$UPDATE movimentacao_estoque m SET condicao = 'quarentena',$a$ IN d)=0
     OR position($a$o estoque entrou em quarentena.$a$ IN d)=0
     OR position($a$        UPDATE sncf_tarefas SET titulo = 'RETORNO SEM$a$ IN d)=0
     OR position($a$    FOR r IN SELECT l.sku, sum(l.qtd_recebida) AS qtd FROM xpm_termo_linha l$a$ IN d)=0
     OR position($a$      ELSIF r.qtd > v_pend THEN
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', v_pend, 'condicao', 'quarentena');
        v_div := v_div || (r.sku||': '||r.qtd||' un recebidas, '||v_pend||' pendentes');
      ELSE
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', r.qtd, 'condicao', 'quarentena');
      END IF;$a$ IN d)=0 THEN
    RAISE EXCEPTION 'fn_termo_rotear_devolucao: âncora não encontrada';
  END IF;
  d := replace(d, $a$UPDATE movimentacao_estoque m SET condicao = 'quarentena',$a$, $a$UPDATE movimentacao_estoque m SET condicao = 'sadio',$a$);
  d := replace(d, $a$o estoque entrou em quarentena.$a$, $a$o estoque já entrou no saldo.$a$);
  d := replace(d, $a$        UPDATE sncf_tarefas SET titulo = 'RETORNO SEM$a$, $a$        -- ELIMINAR-QUARENTENA (09/12/2026): a não conforme do termo sai do sadio para nao_conforme.
        FOR r IN SELECT l.sku, sum(coalesce(l.qtd_nao_conforme,0)) AS qtd FROM xpm_termo_linha l
                  WHERE l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n GROUP BY l.sku
                 HAVING sum(coalesce(l.qtd_nao_conforme,0)) > 0 LOOP
          PERFORM reclassificar_condicao_estoque(r.sku, v_te.centro_codigo, 'sadio', 'nao_conforme', r.qtd, v_n,
                  'Retorno SEM devolução aberta — não conforme no Termo '||v_te.numero, NULL);
        END LOOP;
        UPDATE sncf_tarefas SET titulo = 'RETORNO SEM$a$);
  d := replace(d, $a$    FOR r IN SELECT l.sku, sum(l.qtd_recebida) AS qtd FROM xpm_termo_linha l$a$,
    $a$    -- ELIMINAR-QUARENTENA (09/12/2026): qtd_recebida inclui a não conforme; teto da pendência corta primeiro do sadio.
    FOR r IN SELECT l.sku, sum(l.qtd_recebida) AS qtd, least(sum(coalesce(l.qtd_nao_conforme,0)), sum(l.qtd_recebida)) AS qnc FROM xpm_termo_linha l$a$);
  d := replace(d, $a$      ELSIF r.qtd > v_pend THEN
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', v_pend, 'condicao', 'quarentena');
        v_div := v_div || (r.sku||': '||r.qtd||' un recebidas, '||v_pend||' pendentes');
      ELSE
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', r.qtd, 'condicao', 'quarentena');
      END IF;$a$, $a$      ELSE
        IF r.qtd > v_pend THEN
          v_div := v_div || (r.sku||': '||r.qtd||' un recebidas, '||v_pend||' pendentes');
        END IF;
        IF least(r.qtd, v_pend) - least(r.qnc, v_pend) > 0 THEN
          v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', least(r.qtd, v_pend) - least(r.qnc, v_pend), 'condicao', 'sadio');
        END IF;
        IF least(r.qnc, v_pend) > 0 THEN
          v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', least(r.qnc, v_pend), 'condicao', 'nao_conforme');
        END IF;
      END IF;$a$);
  d := replace(d, 'estoque fica (verdade física) em quarentena', 'estoque fica (verdade física) no saldo sadio');
  d := replace(d, '-> estoque em quarentena + tarefa', '-> estoque sadio + tarefa');
  EXECUTE d;

  SELECT pg_get_functiondef('public.fn_trs_receber_destino(uuid,date,jsonb,text)'::regprocedure) INTO d;
  IF position($a$('entrada',  v_exc, 'quarentena', 'excesso_recebimento')$a$ IN d)=0 THEN
    RAISE EXCEPTION 'fn_trs_receber_destino: âncora não encontrada';
  END IF;
  d := replace(d, $a$('entrada',  v_exc, 'quarentena', 'excesso_recebimento')$a$, $a$('entrada',  v_exc, 'sadio', 'excesso_recebimento')$a$);
  d := replace(d, 'excesso -> quarentena.', 'excesso -> sadio (ELIMINAR-QUARENTENA 09/12/2026).');
  EXECUTE d;

  SELECT pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure) INTO d;
  IF position($a$union all
select 'liberar_quarentena'$a$ IN d)=0 THEN RAISE EXCEPTION 'fn_processo_devolucao_devidas: âncora não encontrada'; END IF;
  d := substr(d, 1, position($a$union all
select 'liberar_quarentena'$a$ IN d)-1)
    || substr(d, position($a$union all
-- MARKETPLACE (06/12/2026)$a$ IN d));
  IF d ILIKE '%quarentena%' THEN RAISE EXCEPTION 'fn_processo_devolucao_devidas: corte incompleto'; END IF;
  EXECUTE d;
END $mig$;

-- Saldo atual: mesmos pares saída/entrada que reclassificar_condicao_estoque grava (quarentena -> sadio),
-- sem a trava de NF de retorno, porque a decisão é que íntegro já é vendável. Saldo líquido zero não se mexe.
DO $$
DECLARE x record; v_saida uuid; v_entrada uuid; v_custo numeric; v_obs text := 'Quarentena eliminada 09/12/2026 | quarentena -> sadio';
BEGIN
  FOR x IN SELECT m.sku, m.centro_id, m.devolucao_id, sum(m.quantidade) AS q
             FROM public.movimentacao_estoque m
            WHERE m.condicao='quarentena'
            GROUP BY m.sku, m.centro_id, m.devolucao_id
           HAVING sum(m.quantidade) > 0
              AND (SELECT sum(m2.quantidade) FROM public.movimentacao_estoque m2
                    WHERE m2.condicao='quarentena' AND m2.sku=m.sku AND m2.centro_id=m.centro_id) > 0 LOOP
    SELECT avg(custo_aterrissagem) INTO v_custo FROM public.custo_aterrissagem WHERE sku=x.sku;
    INSERT INTO public.movimentacao_estoque (sku,tipo,quantidade,origem,referencia,condicao,centro_id,motivo,classe,doc_tipo,custo_unitario,obs,devolucao_id)
    VALUES (x.sku,'saida',-x.q,'reclassificacao','RECLASS','quarentena',x.centro_id,'reclassificacao_saida','produto_acabado','laudo',v_custo,v_obs,x.devolucao_id)
    RETURNING id INTO v_saida;
    INSERT INTO public.movimentacao_estoque (sku,tipo,quantidade,origem,referencia,condicao,centro_id,motivo,classe,doc_tipo,custo_unitario,obs,par_transferencia_id,devolucao_id)
    VALUES (x.sku,'entrada',x.q,'reclassificacao','RECLASS','sadio',x.centro_id,'reclassificacao_entrada','produto_acabado','laudo',v_custo,v_obs,v_saida,x.devolucao_id)
    RETURNING id INTO v_entrada;
    UPDATE public.movimentacao_estoque SET par_transferencia_id=v_entrada WHERE id=v_saida;
  END LOOP;

  PERFORM set_config('app.processo_motor', 'sim', true);
  UPDATE public.sncf_tarefas t SET status='concluida', concluida_em=now(), updated_at=now(),
         evidencia_texto=concat_ws(E'\n', t.evidencia_texto, 'quarentena eliminada em 09/12/2026')
    FROM public.processo_tarefa l JOIN public.processo_passo s ON s.id=l.passo_id
   WHERE l.tarefa_id=t.id AND s.codigo='liberar_quarentena' AND t.status<>'concluida';
  UPDATE public.processo_tarefa l SET fechada_em=now()
    FROM public.processo_passo s
   WHERE s.id=l.passo_id AND s.codigo='liberar_quarentena' AND l.fechada_em IS NULL;
  PERFORM set_config('app.processo_motor', '', true);
END $$;

UPDATE public.estoque_condicao SET ativo=false,
       descricao='Eliminada em 09/12/2026 — conferência já declara íntegro/avaria/não conforme'
 WHERE codigo='quarentena';