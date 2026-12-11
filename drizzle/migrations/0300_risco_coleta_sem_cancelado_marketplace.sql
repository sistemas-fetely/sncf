SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_fila_marketplace_risco_coleta(p_agora timestamptz DEFAULT now())
RETURNS TABLE(pedido_id uuid, id_externo text, marketplace_codigo text, marketplace_nome text, numero_marketplace text,
              nf_numero text, estagio text, corte_coleta time, corte_em timestamptz, situacao text, faturado_em timestamptz, exige_acao_nossa boolean)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT p.id, p.id_externo, ml.codigo, ml.nome, f.numero_loja, p.nf_numero, p.estagio, ml.corte_coleta,
         (((p_agora AT TIME ZONE 'America/Sao_Paulo')::date + ml.corte_coleta) AT TIME ZONE 'America/Sao_Paulo'),
         s.situacao, p.faturado_em, true
  FROM pedidos p
  JOIN bling_pedido_fila_mkt f ON f.pedido_id = p.id
  JOIN marketplace_loja ml ON ml.codigo = f.marketplace_codigo
  CROSS JOIN LATERAL (SELECT fn_marketplace_coleta_situacao(ml.corte_coleta, p_agora,
        (SELECT x.valor::numeric FROM sla_parametro x WHERE x.chave = 'marketplace_corte_coleta_antecedencia_horas' AND x.ativo)) AS situacao) s
  WHERE p.recebido_via = 'marketplace' AND p.cancelado_em IS NULL AND p.nf_numero IS NOT NULL
    AND ml.corte_coleta IS NOT NULL AND s.situacao IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM vw_fila_marketplace_cancelado_tratar c WHERE c.pedido_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM tiktok_pedido t WHERE f.marketplace_codigo = 'TIK' AND t.tiktok_order_id = f.numero_loja
                    AND t.status_pedido = 'Cancelado'
                    AND t.atualizado_em = (SELECT max(t2.atualizado_em) FROM tiktok_pedido t2 WHERE t2.tiktok_order_id = f.numero_loja))
    AND (p.estagio IN ('faturado','pre_separacao','em_separacao')
         OR (p.estagio = 'em_transporte' AND NOT EXISTS (
               SELECT 1 FROM vw_pedido_rastreio_vigente r
               WHERE r.pedido_id = p.id AND r.data_ultima_atualizacao > p.estagio_atualizado_em)))
$$;