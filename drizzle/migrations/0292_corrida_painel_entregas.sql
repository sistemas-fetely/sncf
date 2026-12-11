-- LALAMOVE-PAINEL-ENTREGAS (10/12/2026, Flávio): painel e entregas de transportadora por corrida.
CREATE OR REPLACE VIEW public.vw_corrida_entregas WITH (security_invoker = true) AS
WITH vinc AS (
  SELECT c.transportadora_id, v.pedido_id,
         count(*) AS corridas,
         min(coalesce(c.coleta_em, c.criada_em)) FILTER (WHERE v.finalidade = 'entrega') AS saiu_em,
         max(c.concluida_em) FILTER (WHERE v.finalidade = 'entrega') AS entregue_corrida_em,
         sum(c.distancia_km) FILTER (WHERE v.finalidade = 'entrega') AS km,
         string_agg(DISTINCT c.veiculo, ', ') AS veiculo,
         string_agg('#' || c.codigo_externo, ', ' ORDER BY c.criada_em) AS referencias,
         coalesce(sum(v.valor_rateado) FILTER (WHERE v.finalidade = 'entrega'), 0) AS pago_entrega,
         coalesce(sum(v.valor_rateado) FILTER (WHERE v.finalidade = 'troca'), 0) AS pago_troca
    FROM transportadora_corrida_pedido v JOIN transportadora_corrida c ON c.id = v.corrida_id
   GROUP BY c.transportadora_id, v.pedido_id
), pend AS (
  SELECT x.transportadora_id, u.pedido_id, u.criado_em AS saiu_em, nullif(u.metadata->>'referencia','') AS referencia
    FROM (SELECT DISTINCT ON (e.pedido_id) e.pedido_id, e.criado_em, e.metadata
            FROM pedido_eventos e WHERE e.tipo_evento = 'mesa_despachado' ORDER BY e.pedido_id, e.criado_em DESC) u
    JOIN mesa_sp_executor x ON x.codigo = upper(u.metadata->>'executor') AND x.transportadora_id IS NOT NULL
   WHERE NOT EXISTS (SELECT 1 FROM transportadora_corrida_pedido v JOIN transportadora_corrida c ON c.id = v.corrida_id
                      WHERE v.pedido_id = u.pedido_id AND c.transportadora_id = x.transportadora_id)
)
SELECT vinc.transportadora_id, p.id AS pedido_id, p.id_externo,
       coalesce(nullif(btrim(p.cliente_nome_snapshot), ''), pc.razao_social) AS cliente, p.estagio,
       CASE WHEN p.estagio = 'entregue' THEN 'entregue' ELSE 'em_entrega' END AS situacao,
       coalesce(p.despachado_em, vinc.saiu_em) AS saiu_em, coalesce(p.entregue_em, vinc.entregue_corrida_em) AS entregue_em,
       vinc.corridas, vinc.km, vinc.veiculo, vinc.referencias,
       coalesce(p.valor_frete, 0) AS cobrado, vinc.pago_entrega, vinc.pago_troca,
       coalesce(p.valor_frete, 0) - vinc.pago_entrega - vinc.pago_troca AS diferenca
  FROM vinc JOIN pedidos p ON p.id = vinc.pedido_id LEFT JOIN parceiros_comerciais pc ON pc.id = p.parceiro_id
UNION ALL
SELECT pend.transportadora_id, p.id, p.id_externo,
       coalesce(nullif(btrim(p.cliente_nome_snapshot), ''), pc.razao_social), p.estagio,
       'aguardando_relatorio', coalesce(p.despachado_em, pend.saiu_em), p.entregue_em,
       0, NULL, NULL, pend.referencia, coalesce(p.valor_frete, 0), NULL, NULL, NULL
  FROM pend JOIN pedidos p ON p.id = pend.pedido_id AND p.cancelado_em IS NULL LEFT JOIN parceiros_comerciais pc ON pc.id = p.parceiro_id;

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
         coalesce(sum(p.valor_frete) FILTER (WHERE ped.tem_entrega), 0) AS cobrado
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
       coalesce(pm.cobrado, 0) - cor.custo_total AS resultado
  FROM cor LEFT JOIN pm ON pm.transportadora_id = cor.transportadora_id AND pm.mes = cor.mes;

GRANT SELECT ON public.vw_corrida_entregas, public.vw_corrida_painel_mes TO authenticated;
REVOKE ALL ON public.vw_corrida_entregas, public.vw_corrida_painel_mes FROM anon;