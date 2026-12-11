SET LOCAL lock_timeout = '3s';
-- RESERVA-B2C-CD-UNICO (10/12/2026, Flávio): cada reserva cai em UM centro só; detalhe é a fonte única da gaveta.
CREATE OR REPLACE VIEW public.vw_estoque_reserva_detalhe WITH (security_invoker = true) AS
 SELECT pi.sku,
    alvo.centro_id,
    cdr.codigo AS centro_codigo,
    'pedido'::text AS fonte,
    pe.id AS pedido_id,
    NULL::text AS shopify_id,
    pe.id_externo,
    pe.canal,
    pe.estagio,
    pi.quantidade AS quantidade,
    COALESCE(pol.aguarda_produto, false) AS aguarda_produto,
    COALESCE(pe.recebido_em, (pe.data_pedido)::timestamp with time zone) AS data_ref
   FROM pedido_itens pi
     JOIN pedidos pe ON pe.id = pi.pedido_id
     LEFT JOIN politica_reserva_estoque pol ON pol.estagio = pe.estagio
     CROSS JOIN LATERAL ( SELECT COALESCE(pe.origem_centro_id,
              CASE WHEN pe.canal = 'B2C'::text THEN (
                SELECT c.id FROM bling_pedido_fila_b2c q JOIN centro_distribuicao c ON c.codigo = q.cd_sugerido
                 WHERE (q.pedido_id = pe.id OR (q.pedido_id IS NULL AND q.order_name = ('#'::text || replace(pe.id_externo, 'SHP-'::text, ''::text))))
                   AND q.status = 'aguardando_destino'::text AND q.cd_sugerido IS NOT NULL
                 ORDER BY q.criado_em DESC LIMIT 1) END,
              'a0000000-0000-4000-8000-000000000001'::uuid) AS centro_id) alvo
     LEFT JOIN centro_distribuicao cdr ON cdr.id = alvo.centro_id
  WHERE pi.sku IS NOT NULL
    AND NOT (EXISTS ( SELECT 1 FROM nfs_emitidas nf WHERE nf.pedido_venda_id = pe.id AND nf.situacao = 'autorizada'::text))
    AND (COALESCE(pol.reserva, false) OR (pe.canal = 'B2C'::text AND pe.estagio = 'aguardando_pagamento'::text
         AND COALESCE(pe.recebido_em, (pe.data_pedido)::timestamp with time zone) > (now() - make_interval(hours => COALESCE(cdr.reserva_nao_pago_horas, 24)))))
UNION ALL
 SELECT COALESCE(m.sku, btrim(si.sku)) AS sku,
    alvo.centro_id,
    cdr.codigo AS centro_codigo,
    'shopify_pendente'::text AS fonte,
    NULL::uuid AS pedido_id,
    sp.shopify_id::text AS shopify_id,
    'SHP-'::text || replace(sp.order_name, '#'::text, ''::text) AS id_externo,
    'B2C'::text AS canal,
    'aguardando_pagamento'::text AS estagio,
    (COALESCE(si.current_quantity, si.quantity))::numeric AS quantidade,
    false AS aguarda_produto,
    sp.created_at_shopify AS data_ref
   FROM shopify_pedidos sp
     JOIN shopify_itens si ON si.pedido_id = sp.shopify_id
     LEFT JOIN LATERAL ( SELECT s_1.sku FROM sncf_produtos s_1
          WHERE s_1.codigo_externo = btrim(si.sku) AND s_1.sku <> s_1.codigo_externo LIMIT 1) m ON true
     CROSS JOIN LATERAL ( SELECT COALESCE(
              ( SELECT r_1.centro_id FROM b2c_roteamento_regra r_1
                 WHERE r_1.ativo AND r_1.exclusivo AND r_1.metodo_envio IS NOT NULL AND r_1.metodo_envio = sp.shipping_method
                 ORDER BY r_1.centro_id LIMIT 1),
              CASE WHEN COALESCE(sp.tags, ''::text) ILIKE '%CD-SP%' THEN (SELECT c.id FROM centro_distribuicao c WHERE c.codigo = 'SITE-SP') END,
              'a0000000-0000-4000-8000-000000000001'::uuid) AS centro_id) alvo
     JOIN centro_distribuicao cdr ON cdr.id = alvo.centro_id
  WHERE NOT (lower(btrim(COALESCE(sp.payment_method_raw, ''::text))) = 'tiktok_shop'::text OR COALESCE(sp.tags, ''::text) ~* 'TikTokOrderID:'::text)
    AND sp.financial_status = 'pending'::text AND sp.cancelled_at IS NULL AND si.sku IS NOT NULL
    AND sp.created_at_shopify > (now() - make_interval(hours => COALESCE(cdr.reserva_nao_pago_horas, 24)))
    AND NOT (EXISTS ( SELECT 1 FROM pedidos pe WHERE pe.id_externo = ('SHP-'::text || replace(sp.order_name, '#'::text, ''::text))));

GRANT ALL ON public.vw_estoque_reserva_detalhe TO authenticated, service_role;

CREATE OR REPLACE VIEW public.vw_estoque_centro WITH (security_invoker = true) AS
 WITH pos AS (
         SELECT p_1.sku,
            p_1.centro_id,
            p_1.centro,
            p_1.centro_uf,
            p_1.centro_tipo,
            p_1.centro_vende,
            p_1.centro_contabil,
            sum(p_1.fiscal) FILTER (WHERE p_1.vendavel) AS fiscal_sadio,
            sum(p_1.fiscal) FILTER (WHERE (NOT p_1.vendavel)) AS fiscal_bloqueado,
            sum(p_1.fiscal) AS fiscal_total,
            sum(p_1.fisico) FILTER (WHERE p_1.vendavel) AS fisico_sadio,
            sum(p_1.fisico) AS fisico_total,
            sum(p_1.fiscal_na_contagem) AS fiscal_na_contagem_total,
            sum(p_1.movimento_pos_contagem) AS movimento_pos_contagem,
            sum(p_1.furo_a_investigar) AS furo_fiscal,
            sum(p_1.furo) FILTER (WHERE p_1.furo_esperado) AS furo_fisico_esperado,
            max(p_1.data_contagem) AS contagem_em,
            max(p_1.ultimo_mov) AS ultimo_mov
           FROM vw_estoque_posicao p_1
          GROUP BY p_1.sku, p_1.centro_id, p_1.centro, p_1.centro_uf, p_1.centro_tipo, p_1.centro_vende, p_1.centro_contabil
        ), res AS (
         SELECT d.sku, d.centro_id, sum(d.quantidade) AS reservado,
            COALESCE(sum(d.quantidade) FILTER (WHERE d.aguarda_produto), (0)::numeric) AS aguardando_produto
           FROM vw_estoque_reserva_detalhe d
          GROUP BY d.sku, d.centro_id
        )
 SELECT p.sku,
    s.nome_comercial,
    p.centro_id,
    p.centro,
    p.centro_uf,
    p.centro_tipo,
    p.centro_vende,
    p.centro_contabil,
    COALESCE(p.fiscal_sadio, (0)::numeric) AS fiscal_sadio,
    COALESCE(p.fiscal_bloqueado, (0)::numeric) AS fiscal_bloqueado,
    COALESCE(p.fiscal_total, (0)::numeric) AS fiscal_total,
    p.fisico_sadio,
    p.fisico_total,
    p.furo_fiscal AS furo,
        CASE
            WHEN p.centro_vende THEN COALESCE(r.reservado, (0)::numeric)
            ELSE (0)::numeric
        END AS reservado,
        CASE
            WHEN p.centro_vende THEN COALESCE(r.aguardando_produto, (0)::numeric)
            ELSE (0)::numeric
        END AS reservado_aguardando_produto,
        CASE
            WHEN p.centro_vende THEN GREATEST((COALESCE(p.fiscal_sadio, (0)::numeric) - COALESCE(r.reservado, (0)::numeric)), (0)::numeric)
            ELSE COALESCE(p.fiscal_sadio, (0)::numeric)
        END AS disponivel,
    p.contagem_em,
    p.ultimo_mov,
        CASE
            WHEN (p.contagem_em IS NULL) THEN NULL::integer
            ELSE (CURRENT_DATE - (p.contagem_em)::date)
        END AS dias_desde_contagem,
        CASE
            WHEN p.centro_vende THEN GREATEST((COALESCE(r.reservado, (0)::numeric) - COALESCE(p.fiscal_sadio, (0)::numeric)), (0)::numeric)
            ELSE (0)::numeric
        END AS descoberto,
    p.fiscal_na_contagem_total,
    p.movimento_pos_contagem,
    p.furo_fisico_esperado
   FROM ((pos p
     JOIN sncf_produtos s ON ((s.sku = p.sku)))
     LEFT JOIN res r ON (((r.sku = p.sku) AND (r.centro_id = p.centro_id))));