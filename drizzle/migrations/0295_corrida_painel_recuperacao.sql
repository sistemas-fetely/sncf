SET LOCAL lock_timeout = '3s';
-- LALAMOVE-PAINEL-RECUPERACAO (11/12/2026, Flávio opção 1): venda e percentuais só das entregas.
CREATE OR REPLACE VIEW public.vw_corrida_painel_mes WITH (security_invoker = true) AS
WITH c AS (
  SELECT c.id, c.transportadora_id, c.classificacao, c.valor_total, c.distancia_km,
         date_trunc('month', c.criada_em AT TIME ZONE 'America/Sao_Paulo')::date AS mes
    FROM transportadora_corrida c WHERE c.status = 'concluida'
), cor AS (
  SELECT transportadora_id, mes, count(*) AS corridas, sum(valor_total) AS custo_total, sum(distancia_km) AS km_total,
         coalesce(sum(valor_total) FILTER (WHERE classificacao = 'interna'), 0) AS custo_internas,
         count(*) FILTER (WHERE classificacao = 'a_classificar') AS corridas_a_classificar,
         coalesce(sum(valor_total) FILTER (WHERE classificacao = 'a_classificar'), 0) AS custo_a_classificar
    FROM c GROUP BY 1, 2
), ped AS (
  SELECT c.transportadora_id, c.mes, v.pedido_id,
         coalesce(sum(v.valor_rateado) FILTER (WHERE v.finalidade = 'entrega'), 0) AS pago_entrega,
         coalesce(sum(v.valor_rateado) FILTER (WHERE v.finalidade = 'troca'), 0) AS pago_troca,
         bool_or(v.finalidade = 'entrega') AS tem_entrega
    FROM transportadora_corrida_pedido v JOIN c ON c.id = v.corrida_id GROUP BY 1, 2, 3
), pm AS (
  SELECT ped.transportadora_id, ped.mes, count(*) FILTER (WHERE ped.tem_entrega) AS pedidos,
         sum(ped.pago_entrega) AS pago_entregas, sum(ped.pago_troca) AS pago_trocas,
         coalesce(sum(p.valor_frete) FILTER (WHERE ped.tem_entrega), 0) AS cobrado,
         coalesce(sum(coalesce((SELECT r.valor_mercadoria FROM vw_logistica_remessa r
                                 WHERE r.pedido_id = ped.pedido_id AND r.grao = 'pedido' LIMIT 1), p.valor_liquido))
                  FILTER (WHERE ped.tem_entrega), 0) AS venda
    FROM ped JOIN pedidos p ON p.id = ped.pedido_id GROUP BY 1, 2
)
SELECT cor.transportadora_id, cor.mes, cor.corridas, cor.km_total, cor.custo_total,
       round(cor.custo_total / nullif(cor.km_total, 0), 2) AS custo_km,
       coalesce(pm.pedidos, 0) AS pedidos,
       round(pm.pago_entregas / nullif(pm.pedidos, 0), 2) AS pago_medio_pedido,
       round(pm.cobrado / nullif(pm.pedidos, 0), 2) AS cobrado_medio_pedido,
       coalesce(pm.cobrado, 0) AS cobrado, coalesce(pm.pago_entregas, 0) AS pago_entregas,
       coalesce(pm.cobrado, 0) - coalesce(pm.pago_entregas, 0) AS margem_entregas,
       coalesce(pm.pago_trocas, 0) AS custo_trocas, cor.custo_internas, cor.corridas_a_classificar, cor.custo_a_classificar,
       coalesce(pm.cobrado, 0) - cor.custo_total AS resultado,
       coalesce(pm.venda, 0)::numeric AS venda,
       round(100 * pm.cobrado / nullif(pm.pago_entregas, 0), 1) AS recuperacao_pct,
       round(100 * pm.pago_entregas / nullif(pm.venda, 0), 2) AS frete_sobre_venda_pct,
       round(100 * pm.cobrado / nullif(pm.venda, 0), 2) AS frete_cobrado_sobre_venda_pct,
       round(100 * (pm.pago_entregas - pm.cobrado) / nullif(pm.venda, 0), 2) AS subsidio_sobre_venda_pct
  FROM cor LEFT JOIN pm ON pm.transportadora_id = cor.transportadora_id AND pm.mes = cor.mes;

GRANT SELECT ON public.vw_corrida_painel_mes TO authenticated;
REVOKE ALL ON public.vw_corrida_painel_mes FROM anon;