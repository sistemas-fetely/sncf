SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.vw_pedido_rentabilidade
WITH (security_invoker = true) AS
WITH ped AS (
  SELECT p.* FROM pedidos p
  WHERE p.estagio <> 'cancelado' AND COALESCE(p.canal,'') <> 'interno'
),
nf AS (
  SELECT COALESCE(f.pedido_venda_id, pr.id) AS pedido_id,
         sum(f.receita_produto) AS receita_produto,
         sum(f.receita_frete_rateada) AS frete_cobrado,
         sum(f.icms_valor) AS icms,
         sum(COALESCE(f.cmv,0)) AS cmv,
         bool_or(f.sem_custo) AS sem_custo,
         bool_or(f.nf_estado LIKE 'devolvida%') AS devolvida,
         count(DISTINCT f.nf_id) AS nfs
  FROM vw_fato_faturamento f
  LEFT JOIN pedidos pr ON f.pedido_venda_id IS NULL AND pr.id_externo = f.pedido_ref
  WHERE f.eh_venda
  GROUP BY 1
),
itens AS (
  SELECT i.pedido_id,
         sum(COALESCE(i.subtotal, i.quantidade * i.valor_unitario, 0)) AS receita_produto,
         sum(i.quantidade * ca.custo_aterrissagem) AS cmv,
         bool_or(ca.custo_aterrissagem IS NULL) AS sem_custo
  FROM pedido_itens i
  LEFT JOIN custo_aterrissagem ca ON ca.sku = i.sku
  GROUP BY i.pedido_id
),
ev AS (
  SELECT DISTINCT ON (e.pedido_id) e.pedido_id, e.metadata->>'modal' AS modal, e.metadata->>'executor' AS executor
  FROM pedido_eventos e WHERE e.tipo_evento = 'mesa_despachado'
  ORDER BY e.pedido_id, e.criado_em DESC
),
corr AS (
  SELECT e.pedido_id, count(*) AS n FROM pedido_eventos e WHERE e.tipo_evento = 'corrida_vinculada' GROUP BY 1
),
exc AS (
  SELECT DISTINCT ON (e.pedido_id) e.pedido_id, e.metadata->>'para' AS executor
  FROM pedido_eventos e WHERE e.tipo_evento = 'executor_corrigido'
  ORDER BY e.pedido_id, e.criado_em DESC
),
shp AS (
  SELECT r.order_name, max(r.pedido_total_bruto) AS bruto, sum(r.valor_liquido_mp) AS liquido
  FROM vw_recebivel_b2c_pedido r WHERE r.order_name IS NOT NULL GROUP BY 1
),
mkt AS (SELECT * FROM vw_recebivel_marketplace_pedido),
nsus AS (
  SELECT DISTINCT pedido_id, ltrim(nsu,'0') AS nsu FROM pagamento_link
   WHERE status = 'pago' AND meio = 'cartao_link' AND nsu IS NOT NULL AND pedido_id IS NOT NULL
  UNION
  SELECT DISTINCT pedido_id, ltrim(autorizacao_cartao,'0') FROM titulo_a_receber
   WHERE tipo_pagamento = 'cartao' AND autorizacao_cartao IS NOT NULL AND pedido_id IS NOT NULL
     AND status NOT IN ('cancelado','devolvido','baixado_por_perda')
),
nsu_real AS (
  SELECT n.pedido_id, sum(v.mdr / (SELECT count(DISTINCT n2.pedido_id) FROM nsus n2 WHERE n2.nsu = n.nsu)) AS taxa
  FROM nsus n JOIN safrapay_venda v ON ltrim(v.nsu,'0') = n.nsu AND NOT COALESCE(v.eh_teste,false)
  GROUP BY 1
),
nsu_sem AS (
  SELECT n.pedido_id, count(*) AS n FROM nsus n
  WHERE NOT EXISTS (SELECT 1 FROM safrapay_venda v WHERE ltrim(v.nsu,'0') = n.nsu) GROUP BY 1
),
pix_real AS (
  SELECT l.pedido_id, sum(x.mdr) AS taxa, count(*) AS n
  FROM pagamento_link l
  CROSS JOIN LATERAL (
    SELECT max(v.mdr) AS mdr, count(*) AS c FROM safrapay_venda v
    WHERE v.produto = 'PIX' AND v.valor_bruto = l.valor_pago
      AND v.data_venda BETWEEN (l.pago_em::date - 1) AND (l.pago_em::date + 1)) x
  WHERE l.status = 'pago' AND l.meio IN ('pix_link','pix') AND x.c = 1 AND l.pedido_id IS NOT NULL
  GROUP BY 1
),
pix_sem AS (
  SELECT l.pedido_id, count(*) AS n FROM pagamento_link l
  WHERE l.status = 'pago' AND l.meio IN ('pix_link','pix') AND l.pedido_id IS NOT NULL
    AND (SELECT count(*) FROM safrapay_venda v WHERE v.produto = 'PIX' AND v.valor_bruto = l.valor_pago
          AND v.data_venda BETWEEN (l.pago_em::date - 1) AND (l.pago_em::date + 1)) <> 1
  GROUP BY 1
),
card_tab AS (
  SELECT l.pedido_id,
         sum(l.valor_pago * COALESCE(tp.taxa_percentual, tp1.taxa_percentual) / 100) AS taxa,
         bool_and(COALESCE(tp.taxa_percentual, tp1.taxa_percentual) IS NOT NULL) AS ok
  FROM pagamento_link l
  LEFT JOIN safrapay_taxa_parcelamento tp ON tp.parcelas = COALESCE(l.max_parcelas,1)
  LEFT JOIN safrapay_taxa_parcelamento tp1 ON tp1.parcelas = 1
  WHERE l.status = 'pago' AND l.meio = 'cartao_link' AND l.pedido_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM safrapay_venda v WHERE ltrim(v.nsu,'0') = ltrim(COALESCE(l.nsu,''),'0'))
  GROUP BY 1
),
com AS (
  SELECT pedido_id, sum(valor_devido) AS valor FROM comissao_apuracao WHERE pedido_id IS NOT NULL GROUP BY 1
),
fr AS (SELECT pedido_id, custo_real, custo_fonte FROM vw_pedido_frete_real),
base AS (
  SELECT p.id AS pedido_id, p.id_externo, p.canal, p.origem,
    CASE WHEN p.id_externo LIKE 'SHP-%' THEN 'Shopify'
         WHEN p.id_externo LIKE 'ML-%' THEN 'Mercado Livre'
         WHEN p.id_externo LIKE 'TIK-%' THEN 'TikTok'
         WHEN p.origem = 'venda_direta' THEN 'Venda Direta'
         WHEN p.origem = 'fop' THEN 'FOP' END AS marketplace,
    p.origem_centro_id AS cd_id, cd.rotulo_curto AS cd,
    CASE WHEN corr.n > 0 THEN 'FRETE_FETELY'
         WHEN ev.modal IS NOT NULL THEN ev.modal
         WHEN p.id_externo LIKE 'ML-%' THEN 'MERCADO_ENVIOS'
         WHEN p.transportadora_id IS NOT NULL THEN 'TRANSPORTADORA'
         ELSE NULL END AS modal,
    COALESCE(exc.executor, CASE WHEN corr.n > 0 THEN 'LALAMOVE' END, ev.executor, tr.razao_social) AS executor,
    p.data_pedido, date_trunc('month', p.data_pedido)::date AS mes,
    COALESCE(pc.nome_fantasia, pc.razao_social, p.cliente_nome_snapshot) AS cliente,
    p.frete_tipo, p.forma_solicitada, p.vendedor_id,
    CASE WHEN nf.pedido_id IS NOT NULL THEN 'nf' ELSE 'pedido' END AS receita_fonte,
    COALESCE(nf.receita_produto, it.receita_produto, 0) AS receita_produto,
    CASE WHEN nf.pedido_id IS NOT NULL THEN nf.frete_cobrado ELSE COALESCE(p.valor_frete,0) END AS frete_cobrado,
    nf.icms,
    CASE WHEN nf.pedido_id IS NOT NULL THEN nf.cmv ELSE it.cmv END AS cmv,
    COALESCE(nf.sem_custo, it.sem_custo, true) AS sem_custo,
    COALESCE(nf.devolvida,false) AS nf_devolvida,
    -- frete real: custo próprio; senão, frete cobrado pelo marketplace; retirada/FOB = 0
    COALESCE(fr.custo_real,
      CASE WHEN COALESCE(mkt.mp_frete,0) > 0 THEN mkt.mp_frete END,
      CASE WHEN ev.modal = 'RETIRADA' OR p.frete_tipo = 'FOB_CLIENTE' THEN 0 END) AS frete_real,
    CASE WHEN fr.custo_real IS NOT NULL THEN fr.custo_fonte
         WHEN COALESCE(mkt.mp_frete,0) > 0 THEN 'marketplace'
         WHEN ev.modal = 'RETIRADA' OR p.frete_tipo = 'FOB_CLIENTE' THEN 'sem_custo_fetely' END AS frete_fonte,
    CASE
      WHEN shp.order_name IS NOT NULL THEN round(shp.bruto - shp.liquido, 2)
      WHEN mkt.pedido_id IS NOT NULL THEN COALESCE(mkt.mp_comissao,0) + COALESCE(mkt.mp_parcelamento,0) + COALESCE(mkt.mp_impostos,0)
      WHEN COALESCE(nr.taxa,0) + COALESCE(pr2.taxa,0) > 0 OR ct.pedido_id IS NOT NULL
        THEN round(COALESCE(nr.taxa,0) + COALESCE(pr2.taxa,0) + CASE WHEN ct.ok THEN ct.taxa ELSE 0 END, 2)
      WHEN p.forma_solicitada IN ('sem_pagamento','conta_corrente','haver') THEN 0
      ELSE NULL END AS taxa_pagamento,
    CASE
      WHEN shp.order_name IS NOT NULL THEN 'mercado_pago'
      WHEN mkt.pedido_id IS NOT NULL THEN 'marketplace'
      WHEN COALESCE(nr.taxa,0) + COALESCE(pr2.taxa,0) > 0 OR ct.pedido_id IS NOT NULL THEN
        CASE WHEN COALESCE(ps.n,0) > 0 OR (ct.pedido_id IS NOT NULL AND NOT ct.ok) THEN 'parcial'
             WHEN ct.pedido_id IS NOT NULL AND COALESCE(nr.taxa,0) + COALESCE(pr2.taxa,0) = 0 THEN 'tabela'
             WHEN ct.pedido_id IS NOT NULL THEN 'safrapay+tabela'
             ELSE 'safrapay' END
      WHEN p.forma_solicitada IN ('sem_pagamento','conta_corrente','haver') THEN 'sem_taxa'
      ELSE 'nao_apurado' END AS taxa_fonte,
    com.valor AS comissao_representante,
    (p.canal = 'B2B' AND p.vendedor_id IS NOT NULL AND com.pedido_id IS NULL) AS comissao_pendente
  FROM ped p
  LEFT JOIN nf ON nf.pedido_id = p.id
  LEFT JOIN itens it ON it.pedido_id = p.id
  LEFT JOIN ev ON ev.pedido_id = p.id
  LEFT JOIN corr ON corr.pedido_id = p.id
  LEFT JOIN exc ON exc.pedido_id = p.id
  LEFT JOIN centro_distribuicao cd ON cd.id = p.origem_centro_id
  LEFT JOIN parceiros_comerciais pc ON pc.id = p.parceiro_id
  LEFT JOIN parceiros_comerciais tr ON tr.id = p.transportadora_id
  LEFT JOIN shp ON p.id_externo LIKE 'SHP-%' AND shp.order_name = '#' || substr(p.id_externo, 5)
  LEFT JOIN mkt ON mkt.pedido_id = p.id
  LEFT JOIN nsu_real nr ON nr.pedido_id = p.id
  LEFT JOIN nsu_sem ns ON ns.pedido_id = p.id
  LEFT JOIN pix_real pr2 ON pr2.pedido_id = p.id
  LEFT JOIN pix_sem ps ON ps.pedido_id = p.id
  LEFT JOIN card_tab ct ON ct.pedido_id = p.id
  LEFT JOIN com ON com.pedido_id = p.id
  LEFT JOIN fr ON fr.pedido_id = p.id
),
calc AS (
  SELECT b.*,
    b.receita_produto + COALESCE(b.frete_cobrado,0) - COALESCE(b.icms,0) - COALESCE(b.cmv,0)
      - COALESCE(b.frete_real,0) - COALESCE(b.taxa_pagamento,0) - COALESCE(b.comissao_representante,0) AS margem_contribuicao,
    COALESCE(b.frete_cobrado,0) - b.frete_real AS margem_frete,
    array_remove(ARRAY[
      CASE WHEN b.receita_fonte = 'pedido' THEN 'sem_nf' END,
      CASE WHEN b.sem_custo THEN 'sem_custo_produto' END,
      CASE WHEN b.frete_real IS NULL THEN 'frete_sem_custo' END,
      CASE WHEN b.taxa_pagamento IS NULL OR b.taxa_fonte = 'parcial' THEN 'taxa_nao_apurada' END,
      CASE WHEN b.comissao_pendente THEN 'comissao_nao_apurada' END,
      CASE WHEN b.nf_devolvida THEN 'nf_devolvida' END
    ], NULL) AS pendencias
  FROM base b
)
SELECT pedido_id, id_externo, canal, origem, marketplace, cd_id, cd, modal, executor,
  data_pedido, mes, cliente, frete_tipo, receita_fonte,
  round(receita_produto,2) AS receita_produto, round(frete_cobrado,2) AS frete_cobrado,
  round(icms,2) AS icms, round(cmv,2) AS cmv,
  round(frete_real,2) AS frete_real, frete_fonte,
  taxa_pagamento, taxa_fonte, round(comissao_representante,2) AS comissao_representante,
  round(margem_contribuicao,2) AS margem_contribuicao,
  CASE WHEN receita_produto + COALESCE(frete_cobrado,0) > 0
       THEN round(margem_contribuicao / (receita_produto + COALESCE(frete_cobrado,0)), 4) END AS margem_pct,
  round(margem_frete,2) AS margem_frete,
  cardinality(pendencias) = 0 AS completo,
  pendencias
FROM calc;

GRANT SELECT ON public.vw_pedido_rentabilidade TO authenticated;
GRANT SELECT ON public.vw_pedido_rentabilidade TO service_role;
REVOKE ALL ON public.vw_pedido_rentabilidade FROM anon;
COMMENT ON VIEW public.vw_pedido_rentabilidade IS 'Margem de contribuição por pedido (não cancelado, sem internos). Fontes: vw_fato_faturamento (eh_venda) ou pedido_itens; vw_pedido_frete_real; vw_recebivel_b2c_pedido/vw_recebivel_marketplace_pedido/safrapay_venda/safrapay_taxa_parcelamento; comissao_apuracao.';