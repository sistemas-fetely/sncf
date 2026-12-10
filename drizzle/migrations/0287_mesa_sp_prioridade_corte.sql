SET LOCAL lock_timeout = '3s';
-- MESA-SP-PRIORIDADE (10/12/2026, Flávio): prioridade por horário de corte + Despacho separa
-- "fecha sozinho" (rastreio / relatório de corridas) de "precisa registrar"; Lalamove sem referência obrigatória.

CREATE TABLE IF NOT EXISTS public.mesa_sp_modal_operacao (
  modal_codigo text PRIMARY KEY,
  hora_corte time,
  corte_flexivel boolean NOT NULL DEFAULT false,
  preparo_min integer NOT NULL DEFAULT 60 CHECK (preparo_min >= 0),
  fechamento text NOT NULL DEFAULT 'manual' CHECK (fechamento IN ('manual','rastreio','relatorio_corrida')),
  fechamento_transportadora_id uuid,
  fechamento_prazo_horas integer NOT NULL DEFAULT 24 CHECK (fechamento_prazo_horas > 0),
  ativo boolean NOT NULL DEFAULT true,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mesa_sp_modal_operacao IS 'Mesa SP: horário de corte, tempo de preparo e como o despacho fecha, por modalidade (b2c_modal_entrega.codigo).';
ALTER TABLE public.mesa_sp_modal_operacao ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mesa_sp_modal_operacao_leitura ON public.mesa_sp_modal_operacao;
CREATE POLICY mesa_sp_modal_operacao_leitura ON public.mesa_sp_modal_operacao FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.mesa_sp_modal_operacao FROM anon;
GRANT SELECT ON public.mesa_sp_modal_operacao TO authenticated;

INSERT INTO public.mesa_sp_modal_operacao (modal_codigo, hora_corte, corte_flexivel, preparo_min, fechamento, fechamento_transportadora_id, fechamento_prazo_horas) VALUES
  ('CORREIOS',       '13:00', false, 90, 'rastreio',          NULL, 24),
  ('MERCADO_ENVIOS', '15:00', false, 90, 'manual',            NULL, 24),
  ('FRETE_FETELY',   '16:00', true,  60, 'relatorio_corrida', (SELECT transportadora_id FROM public.mesa_sp_executor WHERE codigo = 'LALAMOVE'), 24),
  ('SHOPEE_ENVIOS',  NULL,    false, 90, 'manual',            NULL, 24),
  ('TRANSPORTADORA', NULL,    false, 90, 'manual',            NULL, 24),
  ('RETIRADA',       NULL,    false, 60, 'manual',            NULL, 24)
ON CONFLICT (modal_codigo) DO NOTHING;

UPDATE public.mesa_sp_executor SET exige_referencia = false WHERE codigo = 'LALAMOVE' AND exige_referencia;

CREATE OR REPLACE VIEW public.vw_mesa_sp_prioridade WITH (security_invoker = true) AS
WITH base AS (
  SELECT q.pedido_id, q.etapa,
         greatest(coalesce(q.despachar_ate, '-infinity'::date), coalesce(q.agendado_para, '-infinity'::date)) AS nao_antes_de,
         upper(coalesce(nullif(q.modal_efetivo, ''), public.fn_mesa_sp_modal_sugerido(q.pedido_id)->>'modal', '')) AS modal,
         (now() AT TIME ZONE 'America/Sao_Paulo') AS agora_local,
         (SELECT max(d.criado_em) FROM public.pedido_eventos d
           WHERE d.pedido_id = q.pedido_id AND d.tipo_evento = 'mesa_documentos_ok') AS documentos_em
    FROM public.vw_mesa_sp_quadro q
), cfg AS (
  SELECT b.*, o.hora_corte, o.corte_flexivel, o.preparo_min, o.fechamento,
         o.fechamento_transportadora_id, o.fechamento_prazo_horas
    FROM base b
    LEFT JOIN public.mesa_sp_modal_operacao o ON o.modal_codigo = b.modal AND o.ativo
), dia AS (
  SELECT c.*,
         CASE WHEN c.hora_corte IS NOT NULL THEN (
           SELECT g::date FROM generate_series(
                    greatest(c.agora_local::date, c.nao_antes_de)::timestamp,
                    greatest(c.agora_local::date, c.nao_antes_de)::timestamp + interval '10 days',
                    interval '1 day') g
            WHERE extract(isodow FROM g) < 6 AND (g::date + c.hora_corte) > c.agora_local
            ORDER BY g LIMIT 1)
         END AS dia_corte
    FROM cfg c
), sit AS (
  SELECT d.*,
         d.etapa IN ('despacho', 'nf_emitida') AS no_despacho,
         CASE
           WHEN d.fechamento = 'rastreio'
                AND EXISTS (SELECT 1 FROM public.vw_pedido_rastreio_vigente r WHERE r.pedido_id = d.pedido_id) THEN 'rastreio'
           WHEN d.fechamento = 'relatorio_corrida' THEN 'relatorio_corrida'
           ELSE 'manual'
         END AS fecha_por
    FROM dia d
)
SELECT s.pedido_id,
       s.modal,
       CASE WHEN s.dia_corte IS NOT NULL THEN ((s.dia_corte + s.hora_corte) AT TIME ZONE 'America/Sao_Paulo') END AS corte_em,
       CASE WHEN s.dia_corte IS NOT NULL
            THEN (((s.dia_corte + s.hora_corte) - make_interval(mins => s.preparo_min)) AT TIME ZONE 'America/Sao_Paulo') END AS puxar_ate,
       coalesce(s.corte_flexivel, false) AS corte_flexivel,
       CASE WHEN NOT s.no_despacho THEN NULL
            WHEN s.fecha_por = 'manual' THEN 'precisa_registrar'
            WHEN s.fecha_por = 'relatorio_corrida' AND EXISTS (
                   SELECT 1 FROM public.transportadora_corrida_importacao i
                    WHERE i.transportadora_id = s.fechamento_transportadora_id
                      AND i.periodo_fim >= (s.documentos_em AT TIME ZONE 'America/Sao_Paulo')::date) THEN 'nao_fechou'
            WHEN s.fecha_por = 'rastreio' AND s.documentos_em < now() - make_interval(hours => s.fechamento_prazo_horas) THEN 'nao_fechou'
            ELSE 'fecha_sozinho'
       END AS despacho_status,
       CASE WHEN NOT s.no_despacho THEN NULL
            WHEN s.fecha_por = 'manual' THEN 'Registre o despacho: esta modalidade não fecha sozinha'
            WHEN s.fecha_por = 'relatorio_corrida' AND EXISTS (
                   SELECT 1 FROM public.transportadora_corrida_importacao i
                    WHERE i.transportadora_id = s.fechamento_transportadora_id
                      AND i.periodo_fim >= (s.documentos_em AT TIME ZONE 'America/Sao_Paulo')::date)
              THEN 'O relatório de corridas desse dia já foi importado e nenhuma corrida bateu: registre o despacho (motoboy?)'
            WHEN s.fecha_por = 'relatorio_corrida' THEN 'Fecha sozinho com o relatório de corridas do dia seguinte'
            WHEN s.documentos_em < now() - make_interval(hours => s.fechamento_prazo_horas)
              THEN 'Sem movimento no rastreio no prazo: confira a postagem'
            ELSE 'Fecha sozinho pelo rastreio dos Correios'
       END AS despacho_status_motivo
  FROM sit s;

GRANT SELECT ON public.vw_mesa_sp_prioridade TO authenticated;
REVOKE ALL ON public.vw_mesa_sp_prioridade FROM anon;