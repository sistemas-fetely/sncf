SET LOCAL lock_timeout = '3s';
ALTER TABLE public.devolucao
  ADD COLUMN IF NOT EXISTS reversa_status_cod integer,
  ADD COLUMN IF NOT EXISTS reversa_status text,
  ADD COLUMN IF NOT EXISTS reversa_status_em timestamptz,
  ADD COLUMN IF NOT EXISTS reversa_prazo_postagem date,
  ADD COLUMN IF NOT EXISTS reversa_consultado_em timestamptz;
CREATE OR REPLACE VIEW public.vw_devolucao_funil AS
 WITH base AS (
         SELECT vd.id,
            vd.numero,
            vd.canal,
            vd.tipo,
            vd.status,
            vd.status_efetivo,
            vd.pedido_id,
            vd.shopify_pedido_id,
            vd.pedido_ref,
            vd.parceiro_id,
            vd.cliente,
            vd.motivo_codigo,
            vd.motivo_rotulo,
            vd.culpa,
            vd.motivo_texto,
            vd.desfecho,
            vd.nf_devolucao,
            vd.valor_credito,
            vd.skus,
            vd.qtd_declarada,
            vd.qtd_retornada,
            vd.qtd_pendente,
            vd.criado_em,
            vd.criado_por,
            vd.encerrado_em,
            vd.cancelado_em,
            vd.cancelado_motivo,
            vd.dias_desde,
            vd.sem_nf_devolucao,
            vd.sem_motivo_classificado,
            vd.snapshot_id,
            vd.estornavel,
            vd.haver_id,
            vd.observacao,
            d.rastreio_reverso,
            d.reversa_origem,
            d.destino_retorno,
            d.recebido_em,
            d.recebido_por,
            d.transferencia_pedido_id,
            d.sem_retorno_fisico,
            d.nf_original_id,
            d.fiscal_acao,
            d.ressarcimento_mov_id,
            sp.tracking_number AS tracking_original
           FROM vw_devolucao vd
             JOIN devolucao d ON d.id = vd.id
             LEFT JOIN shopify_pedidos sp ON sp.shopify_id = vd.shopify_pedido_id
        ), rastro AS (
         SELECT b_1.id,
            COALESCE(b_1.rastreio_reverso,
                CASE
                    WHEN b_1.canal = 'b2c'::text AND pr.status_atual ~~* '%entregue ao remetente%'::text THEN b_1.tracking_original
                    ELSE NULL::text
                END) AS rastreio_efetivo,
            pr.status_atual AS rastreio_status
           FROM base b_1
             LEFT JOIN pedido_rastreamento pr ON pr.codigo_rastreio = COALESCE(b_1.rastreio_reverso, b_1.tracking_original)
        ), nf AS (
         SELECT b_1.id,
            (EXISTS ( SELECT 1
                   FROM nf_devolucao_vinculo v
                  WHERE (v.devolucao_id = b_1.id OR v.nf_saida_id = b_1.nf_original_id) AND v.status = 'confirmado'::text AND v.classe = 'devolucao_comercial'::text)) AS nf_vinculo_confirmado,
            ( SELECT s.nf_numero
                   FROM nf_devolucao_vinculo v
                     JOIN nfs_stage s ON s.id = v.nfs_stage_id
                  WHERE (v.devolucao_id = b_1.id OR v.devolucao_id IS NULL AND v.nf_saida_id = b_1.nf_original_id) AND v.status = 'sugerido'::text AND v.classe = 'devolucao_comercial'::text
                  ORDER BY v.criado_em DESC
                 LIMIT 1) AS nf_retorno_sugerida,
            ( SELECT v.id
                   FROM nf_devolucao_vinculo v
                  WHERE (v.devolucao_id = b_1.id OR v.devolucao_id IS NULL AND v.nf_saida_id = b_1.nf_original_id) AND v.status = 'sugerido'::text AND v.classe = 'devolucao_comercial'::text
                  ORDER BY v.criado_em DESC
                 LIMIT 1) AS nf_vinculo_sugerido_id
           FROM base b_1
        ), refund AS (
         SELECT b_1.id,
            (EXISTS ( SELECT 1
                   FROM shopify_reembolsos r_1,
                    LATERAL jsonb_array_elements(COALESCE(r_1.transactions, '[]'::jsonb)) tx(value)
                  WHERE r_1.order_id = b_1.shopify_pedido_id AND (tx.value ->> 'kind'::text) = 'refund'::text AND ((tx.value ->> 'status'::text) = 'success'::text OR (EXISTS ( SELECT 1
                           FROM shopify_reembolso_mp_confirmacao mc
                          WHERE mc.order_id = r_1.order_id))))) AS refund_ok,
            ( SELECT sum((tx.value ->> 'amount'::text)::numeric) AS sum
                   FROM shopify_reembolsos r_1,
                    LATERAL jsonb_array_elements(COALESCE(r_1.transactions, '[]'::jsonb)) tx(value)
                  WHERE r_1.order_id = b_1.shopify_pedido_id AND (tx.value ->> 'kind'::text) = 'refund'::text AND ((tx.value ->> 'status'::text) = 'success'::text OR (EXISTS ( SELECT 1
                           FROM shopify_reembolso_mp_confirmacao mc
                          WHERE mc.order_id = r_1.order_id)))) AS refund_valor
           FROM base b_1
        ), trs AS (
         SELECT b_1.id,
            t.id_externo AS transferencia_numero,
            t.id IS NOT NULL AND t.cancelado_em IS NULL AND (EXISTS ( SELECT 1
                   FROM nfs_emitidas nfe
                  WHERE nfe.pedido_venda_id = t.id AND nfe.situacao = 'autorizada'::text)) AS transferencia_ok
           FROM base b_1
             LEFT JOIN v_transferencias_internas t ON t.id = b_1.transferencia_pedido_id
        ), est AS (
         SELECT b_1.id,
            (EXISTS ( SELECT 1
                   FROM movimentacao_estoque me
                  WHERE me.devolucao_id = b_1.id AND me.motivo = 'falta_expedicao'::text)) AS estoque_ajustado_ok
           FROM base b_1
        ), ob AS (
         SELECT bool_or(devolucao_etapa.codigo = 'recebida'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_rec,
            bool_or(devolucao_etapa.codigo = 'conferida'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_conf,
            bool_or(devolucao_etapa.codigo = 'nf_resolvida'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_nf,
            bool_or(devolucao_etapa.codigo = 'ressarcida'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_ress,
            bool_or(devolucao_etapa.codigo = 'estoque_ajustado'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_est,
            bool_or(devolucao_etapa.codigo = 'decisao_comercial'::text AND devolucao_etapa.obrigatoria_encerramento) AS o_dec,
            ( SELECT devolucao_etapa_1.aplica_fiscal_acao
                   FROM devolucao_etapa devolucao_etapa_1
                  WHERE devolucao_etapa_1.codigo = 'estoque_ajustado'::text) AS est_aplica
           FROM devolucao_etapa
          WHERE devolucao_etapa.ativo
        ), funil AS (
         SELECT b.id,
            b.numero,
            b.canal,
            b.tipo,
            b.status,
            b.status_efetivo,
            b.pedido_ref,
            b.cliente,
            b.motivo_codigo,
            b.motivo_rotulo,
            b.culpa,
            b.desfecho,
            b.valor_credito,
            b.skus,
            b.qtd_declarada,
            b.qtd_retornada,
            b.qtd_pendente,
            b.dias_desde,
            b.criado_em,
            b.encerrado_em,
            b.destino_retorno,
            cd.codigo AS destino_codigo,
            b.reversa_origem,
            r.rastreio_efetivo,
            r.rastreio_status,
                CASE b.culpa
                    WHEN 'cliente'::text THEN 'cliente'::text
                    WHEN 'fetely'::text THEN 'fetely'::text
                    WHEN 'transportadora'::text THEN 'transportadora'::text
                    ELSE 'indefinido'::text
                END AS frete_reverso_por_conta,
            true AS e1_aberta,
            b.sem_retorno_fisico OR r.rastreio_efetivo IS NOT NULL AS e2_reversa,
            b.sem_retorno_fisico OR b.recebido_em IS NOT NULL AS e3_recebida,
            b.sem_retorno_fisico OR b.qtd_declarada > 0::numeric AND b.qtd_retornada >= b.qtd_declarada AS e4_conferida,
            n.nf_vinculo_confirmado OR b.nf_devolucao IS NOT NULL OR b.fiscal_acao = 'cancelar_nf'::text AND (EXISTS ( SELECT 1
                   FROM nfs_emitidas nfo
                  WHERE nfo.id = b.nf_original_id AND nfo.situacao = 'cancelada'::text)) AS e5_nf_resolvida,
                CASE
                    WHEN b.desfecho = 'haver'::text THEN b.haver_id IS NOT NULL
                    WHEN b.desfecho = 'abater_divida'::text THEN true
                    WHEN b.desfecho = 'sem_ressarcimento'::text THEN true
                    WHEN b.ressarcimento_mov_id IS NOT NULL THEN true
                    WHEN b.canal = 'b2c'::text THEN COALESCE(f.refund_ok, false)
                    WHEN b.canal = 'site_sp'::text THEN (EXISTS ( SELECT 1
                       FROM vd_devolucao x
                      WHERE x.devolucao_id = b.id AND x.status = 'concluida'::text))
                    ELSE b.haver_id IS NOT NULL
                END AS e6_ressarcida,
            b.status = ANY (ARRAY['encerrada'::text, 'cancelada'::text]) AS e7_encerrada,
            b.desfecho IS DISTINCT FROM 'nenhum'::text AS e_decisao_comercial,
            n.nf_vinculo_confirmado,
            n.nf_retorno_sugerida,
            n.nf_vinculo_sugerido_id,
            f.refund_ok,
            f.refund_valor,
            b.recebido_em,
            b.recebido_por,
            b.haver_id,
            b.snapshot_id,
            COALESCE(b.motivo_rotulo, b.motivo_texto) AS motivo_exibicao,
            fn_devolucao_exige_transferencia_cd(b.destino_retorno, b.canal) AS exige_transferencia_cd,
            b.transferencia_pedido_id,
            t.transferencia_numero,
            COALESCE(t.transferencia_ok, false) AS transferencia_ok,
            b.sem_retorno_fisico,
            b.fiscal_acao,
            COALESCE(e.estoque_ajustado_ok, false) AS e_estoque_ajustado,
            b.ressarcimento_mov_id
           FROM base b
             LEFT JOIN rastro r ON r.id = b.id
             LEFT JOIN nf n ON n.id = b.id
             LEFT JOIN refund f ON f.id = b.id
             LEFT JOIN trs t ON t.id = b.id
             LEFT JOIN est e ON e.id = b.id
             LEFT JOIN centro_distribuicao cd ON cd.id = b.destino_retorno
        )
 SELECT fu.id,
    fu.numero,
    fu.canal,
    fu.tipo,
    fu.status,
    fu.status_efetivo,
    fu.pedido_ref,
    fu.cliente,
    fu.motivo_codigo,
    fu.motivo_rotulo,
    fu.culpa,
    fu.desfecho,
    fu.valor_credito,
    fu.skus,
    fu.qtd_declarada,
    fu.qtd_retornada,
    fu.qtd_pendente,
    fu.dias_desde,
    fu.criado_em,
    fu.encerrado_em,
    fu.destino_retorno,
    fu.destino_codigo,
    fu.reversa_origem,
    fu.rastreio_efetivo,
    fu.rastreio_status,
    fu.frete_reverso_por_conta,
    fu.e1_aberta,
    fu.e2_reversa,
    fu.e3_recebida,
    fu.e4_conferida,
    fu.e5_nf_resolvida,
    fu.e6_ressarcida,
    fu.e7_encerrada,
    fu.nf_vinculo_confirmado,
    fu.nf_retorno_sugerida,
    fu.refund_ok,
    fu.refund_valor,
    fu.recebido_em,
    fu.recebido_por,
    fu.haver_id,
    fu.snapshot_id,
    fu.motivo_exibicao,
    fu.exige_transferencia_cd,
    fu.transferencia_pedido_id,
    fu.transferencia_numero,
    fu.transferencia_ok,
        CASE
            WHEN fu.status = ANY (ARRAY['cancelada'::text, 'encerrada'::text]) THEN ARRAY[]::text[]
            ELSE array_remove(ARRAY[
            CASE
                WHEN ob.o_dec AND NOT fu.e_decisao_comercial THEN 'Decisão comercial'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_rec AND NOT fu.e3_recebida THEN 'Recebimento'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_nf AND NOT fu.e5_nf_resolvida AND fu.destino_codigo ~~ 'XPM%'::text THEN 'NF de retorno'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_conf AND NOT fu.e4_conferida THEN 'Conferência'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_est AND (ob.est_aplica IS NULL OR (fu.fiscal_acao = ANY (ob.est_aplica))) AND NOT fu.e_estoque_ajustado THEN 'Ajuste de estoque'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_nf AND NOT fu.e5_nf_resolvida AND (fu.destino_codigo IS NULL OR fu.destino_codigo !~~ 'XPM%'::text) THEN 'NF de retorno'::text
                ELSE NULL::text
            END,
            CASE
                WHEN ob.o_ress AND (fu.desfecho = ANY (ARRAY['reembolso'::text, 'haver'::text])) AND NOT fu.e6_ressarcida THEN 'Ressarcimento'::text
                ELSE NULL::text
            END,
            CASE
                WHEN fu.exige_transferencia_cd AND NOT fu.transferencia_ok THEN 'Transferência de CD'::text
                ELSE NULL::text
            END], NULL::text)
        END AS pendencias_encerramento,
    fu.sem_retorno_fisico,
    fu.fiscal_acao,
    fu.e_estoque_ajustado,
    fu.e_decisao_comercial,
    fu.nf_vinculo_sugerido_id,
    ( SELECT v.grau_sugerido
           FROM nf_devolucao_vinculo v
          WHERE v.id = fu.nf_vinculo_sugerido_id) AS grau_sugerido,
    fu.ressarcimento_mov_id,
    dr.reversa_status_cod,
    dr.reversa_status,
    dr.reversa_status_em,
    dr.reversa_prazo_postagem,
    dr.reversa_consultado_em
   FROM funil fu
     LEFT JOIN devolucao dr ON dr.id = fu.id
     CROSS JOIN ob;
SELECT cron.schedule('correios-reversa-acompanhar-1h', '7 * * * *',
  $c$SELECT public.fn_cron_chamar_edge('correios-reversa-acompanhar-1h','correios-reversa-acompanhar','{}'::jsonb,120000)$c$);