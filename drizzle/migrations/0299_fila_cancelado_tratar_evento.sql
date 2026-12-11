SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_fila_marketplace_cancelado_tratar WITH (security_invoker = true) AS
  SELECT p.id AS pedido_id, p.id_externo, f.marketplace_codigo, ml.nome AS marketplace_nome, f.numero_loja AS numero_marketplace,
         f.bling_numero, p.nf_numero, p.estagio, ev.descricao AS alerta,
         coalesce(nullif(tp.cancel_motivo, ''), ev.descricao) AS motivo,
         true AS exige_acao_nossa
  FROM public.pedidos p
  JOIN public.bling_pedido_fila_mkt f ON f.pedido_id = p.id
  JOIN public.marketplace_loja ml ON ml.codigo = f.marketplace_codigo
  CROSS JOIN LATERAL (
    SELECT e1.descricao FROM public.pedido_eventos e1
    WHERE e1.pedido_id = p.id AND e1.tipo_evento IN ('alerta_disparado','erro_automacao')
      AND e1.descricao ILIKE 'Cancelado no marketplace%'
      AND e1.criado_em > coalesce((SELECT max(z.criado_em) FROM public.pedido_eventos z
                                   WHERE z.pedido_id = p.id AND z.tipo_evento NOT IN ('alerta_disparado','erro_automacao','anotacao')), '-infinity')
    ORDER BY e1.criado_em DESC LIMIT 1) ev
  LEFT JOIN LATERAL (SELECT t.cancel_motivo FROM public.tiktok_pedido t
                     WHERE f.marketplace_codigo = 'TIK' AND t.tiktok_order_id = f.numero_loja
                     ORDER BY t.atualizado_em DESC NULLS LAST LIMIT 1) tp ON true
  WHERE p.recebido_via = 'marketplace' AND p.cancelado_em IS NULL AND p.estagio <> 'cancelado';
GRANT SELECT ON public.vw_fila_marketplace_cancelado_tratar TO authenticated, service_role;