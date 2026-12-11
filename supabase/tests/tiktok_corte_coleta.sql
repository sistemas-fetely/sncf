-- TIKTOK-CORTE-COLETA: roda tudo e desfaz (RAISE no fim). Resultado na mensagem.
DO $$
DECLARE v_out text := ''; v_id uuid; v_t3 uuid;
BEGIN
  -- regra pura (corte 16:00, antecedência 2 h)
  IF fn_marketplace_coleta_situacao('16:00', '2026-12-10 15:00-03', 2) <> 'risco' THEN RAISE EXCEPTION 'R1 15h'; END IF;
  IF fn_marketplace_coleta_situacao('16:00', '2026-12-10 16:30-03', 2) <> 'vencido' THEN RAISE EXCEPTION 'R2 16h30'; END IF;
  IF fn_marketplace_coleta_situacao('16:00', '2026-12-10 13:00-03', 2) IS NOT NULL THEN RAISE EXCEPTION 'R3 13h'; END IF;
  IF fn_marketplace_coleta_situacao(NULL, '2026-12-10 15:00-03', 2) IS NOT NULL THEN RAISE EXCEPTION 'R4 sem corte'; END IF;
  v_out := v_out || 'regra ok;';

  -- 1/2) TIK faturado com NF, ainda não coletado: 15h → risco; 16h30 → vencido
  SELECT p.id INTO v_id FROM pedidos p JOIN bling_pedido_fila_mkt f ON f.pedido_id=p.id
   WHERE f.marketplace_codigo='TIK' AND p.recebido_via='marketplace' AND p.nf_numero IS NOT NULL AND p.cancelado_em IS NULL
     AND p.estagio IN ('faturado','pre_separacao','em_separacao') LIMIT 1;
  IF v_id IS NULL THEN RAISE EXCEPTION 'sem TIK faturado para testar'; END IF;
  IF coalesce((SELECT situacao FROM fn_fila_marketplace_risco_coleta('2026-12-10 15:00-03') WHERE pedido_id=v_id),'') <> 'risco' THEN RAISE EXCEPTION 'T1 risco'; END IF;
  IF coalesce((SELECT situacao FROM fn_fila_marketplace_risco_coleta('2026-12-10 16:30-03') WHERE pedido_id=v_id),'') <> 'vencido' THEN RAISE EXCEPTION 'T2 vencido'; END IF;
  v_out := v_out || 'T1 risco ok;T2 vencido ok;';

  -- 3) TIK em_transporte com TikTok "Aguardando coleta" → não coletado
  SELECT p.id INTO v_t3 FROM pedidos p JOIN bling_pedido_fila_mkt f ON f.pedido_id=p.id
   JOIN tiktok_pedido t ON t.tiktok_order_id=f.numero_loja
   WHERE f.marketplace_codigo='TIK' AND p.recebido_via='marketplace' AND p.estagio='em_transporte' AND p.cancelado_em IS NULL LIMIT 1;
  UPDATE tiktok_pedido t SET status_pedido='A ser enviado', substatus_pedido='Aguardando coleta', atualizado_em=now()+interval '1 day'
   FROM bling_pedido_fila_mkt f WHERE f.pedido_id=v_t3 AND t.tiktok_order_id=f.numero_loja;
  IF NOT EXISTS (SELECT 1 FROM fn_fila_marketplace_nao_coletado(now()) WHERE pedido_id=v_t3) THEN RAISE EXCEPTION 'T3 nao coletado'; END IF;
  v_out := v_out || 'T3 nao coletado ok;';

  -- 4) ML/Shopee sem corte → nada
  IF EXISTS (SELECT 1 FROM fn_fila_marketplace_risco_coleta('2026-12-10 16:30-03') WHERE marketplace_codigo <> 'TIK') THEN RAISE EXCEPTION 'T4 ML/SPE entrou'; END IF;
  v_out := v_out || 'T4 ML sem corte ok;';

  -- 5) cancelado no marketplace com NF → fila da Eva
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, ator_origem)
  VALUES (v_id, 'alerta_disparado', 'Cancelado no marketplace (teste). NÃO cancelado automaticamente — tratar à mão.', 'teste');
  IF NOT EXISTS (SELECT 1 FROM vw_fila_marketplace_cancelado_tratar WHERE pedido_id=v_id AND nf_numero IS NOT NULL) THEN RAISE EXCEPTION 'T5 fila Eva'; END IF;
  v_out := v_out || 'T5 fila Eva ok;';

  RAISE EXCEPTION 'RESULTADO (desfeito): %', v_out;
END $$;
