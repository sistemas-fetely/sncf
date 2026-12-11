SET LOCAL lock_timeout = '3s';
-- TIKTOK-CORTE-COLETA (10/12/2026, Flávio): corte de coleta por marketplace (dimensão) + filas.
ALTER TABLE public.marketplace_loja ADD COLUMN IF NOT EXISTS corte_coleta time;
COMMENT ON COLUMN public.marketplace_loja.corte_coleta IS 'Horário (Brasília) do corte de coleta da transportadora do marketplace. Nulo = sem corte cadastrado (sem alerta).';
UPDATE public.marketplace_loja SET corte_coleta = '16:00' WHERE codigo = 'TIK';

INSERT INTO public.sla_parametro (chave, grupo, label, valor, unidade, descricao, ativo)
SELECT 'marketplace_corte_coleta_antecedencia_horas', 'marketplace', 'Antecedência do alerta de corte de coleta', 2, 'horas',
       'Quantas horas antes do corte de coleta do marketplace o pedido não coletado entra em "Risco de perder a coleta".', true
WHERE NOT EXISTS (SELECT 1 FROM public.sla_parametro WHERE chave = 'marketplace_corte_coleta_antecedencia_horas');

CREATE OR REPLACE FUNCTION public.fn_marketplace_coleta_situacao(p_corte time, p_agora timestamptz, p_antecedencia_h numeric DEFAULT 2)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_corte IS NULL THEN NULL
    WHEN (p_agora AT TIME ZONE 'America/Sao_Paulo')::time >= p_corte THEN 'vencido'
    WHEN (p_agora AT TIME ZONE 'America/Sao_Paulo')::time >= p_corte - make_interval(mins => (coalesce(p_antecedencia_h,2) * 60)::int) THEN 'risco'
    ELSE NULL END
$$;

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
    AND (p.estagio IN ('faturado','pre_separacao','em_separacao')
         OR (p.estagio = 'em_transporte' AND NOT EXISTS (
               SELECT 1 FROM vw_pedido_rastreio_vigente r
               WHERE r.pedido_id = p.id AND r.data_ultima_atualizacao > p.estagio_atualizado_em)))
$$;

CREATE OR REPLACE VIEW public.vw_fila_marketplace_risco_coleta WITH (security_invoker = true) AS
  SELECT * FROM public.fn_fila_marketplace_risco_coleta(now());

CREATE OR REPLACE FUNCTION public.fn_fila_marketplace_nao_coletado(p_agora timestamptz DEFAULT now())
RETURNS TABLE(pedido_id uuid, id_externo text, marketplace_codigo text, numero_marketplace text, nf_numero text,
              embarcado_em timestamptz, status_tiktok text, rastreio_codigo text, rastreio_status text, motivo text, exige_acao_nossa boolean)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT p.id, p.id_externo, f.marketplace_codigo, f.numero_loja, p.nf_numero, p.estagio_atualizado_em,
         tp.status_pedido || coalesce(' / ' || tp.substatus_pedido, ''), r.codigo_rastreio, r.status_atual,
         CASE WHEN tp.status_pedido = 'A ser enviado' OR tp.substatus_pedido IN ('Aguardando coleta','Aguardando envio')
              THEN 'TikTok ainda mostra ' || coalesce(tp.substatus_pedido, tp.status_pedido)
              ELSE 'Rastreio sem evento de coleta 24 h após o embarque' END,
         true
  FROM pedidos p
  JOIN bling_pedido_fila_mkt f ON f.pedido_id = p.id AND f.marketplace_codigo = 'TIK'
  LEFT JOIN LATERAL (SELECT t.status_pedido, t.substatus_pedido FROM tiktok_pedido t
                     WHERE t.tiktok_order_id = f.numero_loja ORDER BY t.atualizado_em DESC NULLS LAST LIMIT 1) tp ON true
  LEFT JOIN LATERAL (SELECT x.codigo_rastreio, x.status_atual, x.data_ultima_atualizacao FROM vw_pedido_rastreio_vigente x
                     WHERE x.pedido_id = p.id ORDER BY x.data_ultima_atualizacao DESC NULLS LAST LIMIT 1) r ON true
  WHERE p.estagio = 'em_transporte' AND p.cancelado_em IS NULL
    AND coalesce(tp.status_pedido, '') <> 'Cancelado'
    AND ( tp.status_pedido = 'A ser enviado' OR tp.substatus_pedido IN ('Aguardando coleta','Aguardando envio')
          OR (p.estagio_atualizado_em < p_agora - interval '24 hours'
              AND (r.data_ultima_atualizacao IS NULL OR r.data_ultima_atualizacao <= p.estagio_atualizado_em)) )
$$;

CREATE OR REPLACE VIEW public.vw_fila_marketplace_nao_coletado WITH (security_invoker = true) AS
  SELECT * FROM public.fn_fila_marketplace_nao_coletado(now());

CREATE OR REPLACE VIEW public.vw_fila_marketplace_cancelado_tratar WITH (security_invoker = true) AS
  SELECT g.pedido_id, g.id_externo, g.marketplace_codigo, g.marketplace_nome, g.numero_marketplace, g.bling_numero,
         g.nf_numero, g.estagio, g.alerta,
         coalesce(nullif(tp.cancel_motivo, ''), g.alerta) AS motivo,
         true AS exige_acao_nossa
  FROM public.vw_gestao_marketplace g
  LEFT JOIN LATERAL (SELECT t.cancel_motivo FROM public.tiktok_pedido t
                     WHERE g.marketplace_codigo = 'TIK' AND t.tiktok_order_id = g.numero_marketplace
                     ORDER BY t.atualizado_em DESC NULLS LAST LIMIT 1) tp ON true
  WHERE g.alerta ILIKE 'Cancelado no marketplace%';

GRANT SELECT ON public.vw_fila_marketplace_risco_coleta, public.vw_fila_marketplace_nao_coletado,
               public.vw_fila_marketplace_cancelado_tratar TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_fila_marketplace_risco_coleta(timestamptz), public.fn_fila_marketplace_nao_coletado(timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_fila_marketplace_risco_coleta(timestamptz), public.fn_fila_marketplace_nao_coletado(timestamptz),
                 public.fn_marketplace_coleta_situacao(time, timestamptz, numeric) TO authenticated, service_role;

INSERT INTO public.tarefas_filas (chave, nome, descricao, departamento_id, fonte_contagem, fonte_tipo, estado, rota, severidade, ativo, ordem, coluna_acao_nossa, coluna_entrada, exec_coluna_id)
SELECT v.chave, v.nome, v.descricao, d.departamento_id, v.fonte, 'view', 'pronta', v.rota, v.sev, true, v.ordem, 'exige_acao_nossa', v.entrada, 'pedido_id'
FROM (VALUES
  ('marketplace_risco_coleta', 'Marketplace — risco de perder a coleta',
   'Pedido com NF e ainda não coletado a 2 h ou menos do corte de coleta do marketplace (marketplace_loja.corte_coleta), ou já vencido. Cobrar a XPM/expedição para entregar ao portador antes do corte.',
   'vw_fila_marketplace_risco_coleta', '/vendas/marketplace?estagio=em_separacao', 'critica', 49, 'faturado_em', 'marketplace_rastreio_parado'),
  ('marketplace_nao_coletado', 'Marketplace — não coletado',
   'TikTok em trânsito no SNCF mas "Aguardando coleta/envio" no TikTok, ou sem evento de coleta 24 h após o embarque XPM. Conferir com a XPM se o volume voltou e reprogramar a coleta.',
   'vw_fila_marketplace_nao_coletado', '/vendas/marketplace?estagio=em_transporte', 'critica', 50, 'embarcado_em', 'marketplace_rastreio_parado'),
  ('marketplace_cancelado_tratar', 'Marketplace — cancelado no marketplace, tratar à mão',
   'Pedido cancelado no marketplace que o SNCF não cancelou sozinho (já tem NF ou saiu). Ver o pedido, a NF e o motivo; cancelar a NF ou abrir a devolução.',
   'vw_fila_marketplace_cancelado_tratar', '/vendas/marketplace', 'alta', 907, NULL, 'marketplace_aguardando_nf')
) AS v(chave, nome, descricao, fonte, rota, sev, ordem, entrada, dept_de)
JOIN public.tarefas_filas d ON d.chave = v.dept_de
WHERE NOT EXISTS (SELECT 1 FROM public.tarefas_filas t WHERE t.chave = v.chave);