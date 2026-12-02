SET LOCAL lock_timeout = '3s';
ALTER TABLE public.devolucao ADD COLUMN IF NOT EXISTS shopify_rastreio_aviso text;
COMMENT ON COLUMN public.devolucao.shopify_rastreio_aviso IS 'Aviso gravado por shopify-fulfillment-push quando o rastreio do reenvio não pode subir sozinho (ex.: pedido fora da janela de 60 dias da Admin API).';
CREATE OR REPLACE VIEW public.vw_devolucao_reenvio AS
 SELECT d.id, d.numero, d.pedido_id, d.endereco_reenvio, d.nf_sub_status, d.nf_sub_numero, d.nf_sub_erro,
    d.reenvio_status, d.reenvio_erro, d.reenvio_em, d.reenvio_forcado_em, d.reenvio_forcado_motivo,
    d.reenvio_xpm_anterior, d.nf_dev_status, v.qtd_declarada, v.qtd_retornada, p.id_externo AS pedido_ref,
    p.xpm_expedicao_codigo, e.codigo AS etapa, e.rotulo AS etapa_rotulo, e.descricao AS etapa_descricao, e.tom AS etapa_tom,
    d.shopify_rastreio_aviso
   FROM devolucao d
     LEFT JOIN vw_devolucao v ON v.id = d.id
     LEFT JOIN pedidos p ON p.id = d.pedido_id
     LEFT JOIN LATERAL ( SELECT
                CASE
                    WHEN d.reenvio_status = 'concluido'::text THEN 'concluido'::text
                    WHEN d.nf_substituta_id IS NOT NULL AND d.reenvio_status = 'erro'::text THEN 'xpm_erro'::text
                    WHEN d.nf_substituta_id IS NOT NULL THEN 'enviando_xpm'::text
                    WHEN d.endereco_reenvio IS NULL THEN 'sem_endereco'::text
                    WHEN d.nf_sub_status = 'rascunho'::text THEN 'nf_rascunho'::text
                    WHEN d.nf_sub_status = 'gerando'::text THEN 'nf_gerando'::text
                    WHEN d.nf_sub_status = 'erro'::text THEN 'nf_erro'::text
                    WHEN d.reenvio_forcado_em IS NULL AND (COALESCE(v.qtd_declarada, 0::numeric) = 0::numeric OR COALESCE(v.qtd_retornada, 0::numeric) <> v.qtd_declarada) THEN 'aguardando_conferencia'::text
                    ELSE 'pronto_gerar_nf'::text
                END AS cod) c ON true
     LEFT JOIN devolucao_reenvio_etapa e ON e.codigo = c.cod
  WHERE d.finalidade = 'devolucao'::text AND d.desfecho = 'reenvio'::text AND d.status <> 'cancelada'::text;