SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_nfe_reconferir_fila(p_limite integer DEFAULT NULL::integer)
 RETURNS TABLE(id uuid, bling_id text, numero text, situacao text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- NF-RECONFERE (26/10/2026): ponto cego do sync — a listagem do Bling mostra cancelada como autorizada e
-- o sync so reabre 40 autorizadas por rodada. Rodizio: PENDENTES PRIMEIRO (rascunho transmitido aparece rapido),
-- depois autorizadas sem pedido ou de transferencia/remessa da janela.
-- CORRIGIR-NF (27/10/2026): NF original de correcao fiscal aberta no caminho cancelar_nf entra SEMPRE e na frente.
-- NF-RECONFERE-PEDIDO (09/11/2026, decisão Flavio; casos VD-0055/0058/0060): NF cancelada direto no Bling ficava
-- "autorizada" no SNCF porque NF de venda com pedido nunca era reconferida.
--   Prioridade 1: NF autorizada de pedido com correção OU devolução/cancelamento aberto (qualquer caminho)
--                 OU (NF-RECONFERE-PEDIDO-CANCELADO-BLING, 04/12/2026, caso ML-0014) pedido ainda não entregue/cancelado
--                 cujo pedido de venda no Bling está Cancelado (situação 12/34).
--   Prioridade 2: pendentes.
--   Prioridade 3 (rodízio): sem pedido/transferência/remessa (janela) + venda de pedido não entregue/cancelado
--   emitida nos últimos nfe_reconferir_janela_pedido_dias.
  SELECT n.id, n.bling_id, n.numero, n.situacao
  FROM nfs_emitidas n
  LEFT JOIN pedidos p ON p.id = n.pedido_venda_id
  LEFT JOIN naturezas_operacao no ON no.id = p.natureza_operacao_id
  LEFT JOIN LATERAL (SELECT true AS aberta FROM devolucao dv
                      WHERE (dv.nf_original_id = n.id OR (dv.pedido_id = n.pedido_venda_id AND n.pedido_venda_id IS NOT NULL))
                        AND dv.status NOT IN ('cancelada','encerrada') AND dv.nf_substituta_id IS NULL
                        AND coalesce(dv.cancelado_em, dv.encerrado_em) IS NULL LIMIT 1) c ON true
  LEFT JOIN LATERAL (SELECT true AS cancelado FROM pedidos_venda pv
                      WHERE p.bling_id_destino IS NOT NULL AND pv.bling_id = p.bling_id_destino
                        AND p.estagio NOT IN ('entregue','cancelado')
                        AND nullif(pv.situacao_raw->>'id','')::int IN (12, 34) LIMIT 1) bc ON true
  WHERE n.tipo = 'saida' AND n.bling_id IS NOT NULL
    AND (n.situacao = 'pendente'
         OR (n.situacao = 'autorizada' AND c.aberta)
         OR (n.situacao = 'autorizada' AND bc.cancelado)
         OR (n.situacao = 'autorizada'
             AND n.data_emissao >= current_date - (SELECT valor::int FROM estoque_parametro WHERE chave = 'nfe_reconferir_janela_dias')
             AND (n.pedido_venda_id IS NULL OR p.canal = 'interno' OR no.familia_processo IN ('transferencia','remessa')))
         OR (n.situacao = 'autorizada' AND n.pedido_venda_id IS NOT NULL
             AND p.estagio NOT IN ('entregue','cancelado')
             AND n.data_emissao >= current_date - (SELECT valor::int FROM estoque_parametro WHERE chave = 'nfe_reconferir_janela_pedido_dias')))
  ORDER BY (coalesce(c.aberta, false) OR coalesce(bc.cancelado, false)) DESC, (n.situacao = 'pendente') DESC, n.reconferida_em NULLS FIRST, n.data_emissao DESC
  LIMIT coalesce(p_limite, (SELECT valor::int FROM estoque_parametro WHERE chave = 'nfe_reconferir_lote'));
$function$;