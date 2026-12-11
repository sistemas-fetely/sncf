-- Teste transacional: a exceção final desfaz inclusive todas as execuções.
DO $$
DECLARE p uuid := '8bfe1698-3d3c-41a6-97ed-f50222b0b01a'; r jsonb; shp uuid;
BEGIN
  UPDATE pedidos SET estagio='em_transporte',entregue_em=null,cancelado_em=null WHERE id=p;
  UPDATE nfs_emitidas SET situacao='cancelada' WHERE pedido_venda_id=p AND tipo='saida';
  r := declarar_cancelamento(p,'total','Teste marketplace sem entrega',null,null,null,false);
  IF r->>'executado' IS DISTINCT FROM 'true' OR (SELECT estagio FROM pedidos WHERE id=p) <> 'cancelado' THEN RAISE EXCEPTION 'T1 cancelamento falhou: %',r; END IF;
  IF r->>'canal' <> 'marketplace' OR NOT (r->'acoes_complementares' ? 'xpm_cancelamento_manual') THEN RAISE EXCEPTION 'T1 canal/aviso %',r; END IF;
  IF EXISTS(SELECT 1 FROM vw_fila_marketplace_cancelado_tratar WHERE pedido_id=p) OR EXISTS(SELECT 1 FROM vw_fila_marketplace_nao_coletado WHERE pedido_id=p) OR EXISTS(SELECT 1 FROM vw_fila_marketplace_risco_coleta WHERE pedido_id=p) THEN RAISE EXCEPTION 'T1 filas'; END IF;
  UPDATE pedidos SET estagio='em_transporte',cancelado_em=null WHERE id=p;
  UPDATE nfs_emitidas SET situacao='autorizada' WHERE pedido_venda_id=p AND tipo='saida';
  r := declarar_cancelamento(p,'total','Teste NF autorizada',null,null,null,false);
  IF r->>'executado' <> 'false' OR NOT (r->'pendencias' ? 'Cancele a NF no Bling antes') OR (SELECT estagio FROM pedidos WHERE id=p) <> 'em_transporte' THEN RAISE EXCEPTION 'T2 trava: %',r; END IF;
  UPDATE pedidos SET entregue_em=now(),estagio='entregue' WHERE id=p;
  r := declarar_cancelamento(p,'total','Teste entregue marketplace',null,null,null,false);
  IF r->>'executado' <> 'true' OR r->>'rpc' <> 'registrar_devolucao_marketplace' OR r->'resultado'->>'devolucao_numero' NOT LIKE 'DEV-MKT-%' THEN RAISE EXCEPTION 'T3 DEV-MKT: %',r; END IF;
  SELECT id INTO shp FROM pedidos WHERE recebido_via IS DISTINCT FROM 'marketplace' AND id_externo LIKE 'SHP-%' AND estagio='em_transporte' LIMIT 1;
  IF shp IS NULL THEN RAISE EXCEPTION 'T4 sem Shopify para testar'; END IF;
  r := declarar_cancelamento(shp,'total','Teste Shopify preservado',null,null,null,true);
  IF r->>'canal' <> 'b2c' OR r->>'rpc' <> 'registrar_devolucao_b2c' THEN RAISE EXCEPTION 'T4 Shopify: %',r; END IF;
  RAISE EXCEPTION 'RESULTADO (desfeito): T1 cancelada → cancelado + filas limpas + aviso XPM; T2 autorizada bloqueada; T3 entregue → DEV-MKT; T4 Shopify preservado';
END $$;
