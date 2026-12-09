SET lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_pipeline_b2c
WITH (security_invoker = true) AS
WITH g AS (
  SELECT estagio,
         count(*) AS qtd,
         sum(total) AS soma_valor,
         count(*) FILTER (WHERE alerta IS NOT NULL) AS com_alerta,
         round(avg(dias_no_estagio), 1) AS dias_medios
  FROM public.vw_gestao_b2c_pedido
  GROUP BY estagio
)
SELECT c.estagio_codigo AS estagio,
       c.rotulo,
       c.ordem,
       c.area,
       c.proxima_acao,
       c.visivel_no_pipeline,
       e.eh_final,
       e.eh_desvio,
       COALESCE(g.qtd, 0::bigint) AS qtd,
       COALESCE(g.soma_valor, 0::numeric) AS soma_valor,
       COALESCE(g.com_alerta, 0::bigint) AS com_alerta,
       g.dias_medios
FROM public.pedido_estagio_canal c
JOIN public.pedido_estagio e ON e.codigo = c.estagio_codigo
LEFT JOIN g ON g.estagio = c.estagio_codigo
WHERE c.canal = 'B2C'::text AND c.ativo
ORDER BY c.ordem;