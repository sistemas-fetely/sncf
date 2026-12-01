SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_mesa_sp_quadro AS
 WITH universo AS (
         SELECT p.id,
            p.id_externo,
            p.estagio,
            p.canal,
            p.valor_liquido,
            p.recebido_em,
            p.endereco_entrega,
            p.parceiro_id,
            p.cliente_nome_snapshot,
            p.origem_centro_id
           FROM pedidos p
          WHERE p.canal = 'B2C'::text AND (p.estagio = ANY (ARRAY['pre_separacao'::text, 'em_separacao'::text])) AND (EXISTS ( SELECT 1
                   FROM pedido_eventos e
                  WHERE e.pedido_id = p.id AND e.tipo_evento = 'roteado_mesa_sp'::text)) AND (EXISTS ( SELECT 1 FROM centro_distribuicao c WHERE c.id = p.origem_centro_id AND fn_estabelecimento_fiscal(c.id) = (( SELECT cs.id FROM centro_distribuicao cs WHERE cs.codigo = 'SITE-SP'::text)))) OR p.canal = 'B2B'::text AND (p.estagio = ANY (ARRAY['pre_separacao'::text, 'em_separacao'::text, 'pre_faturamento'::text, 'faturado'::text])) AND (EXISTS ( SELECT 1
                   FROM centro_distribuicao c
                  WHERE c.id = p.origem_centro_id AND fn_estabelecimento_fiscal(c.id) = (( SELECT cs.id
                           FROM centro_distribuicao cs
                          WHERE cs.codigo = 'SITE-SP'::text)))) OR p.canal = 'interno'::text AND (p.estagio = ANY (ARRAY['pre_separacao'::text, 'em_separacao'::text])) AND (EXISTS ( SELECT 1
                   FROM pedido_eventos e
                  WHERE e.pedido_id = p.id AND e.tipo_evento = 'roteado_mesa_sp'::text)) AND (EXISTS ( SELECT 1
                   FROM centro_distribuicao c
                  WHERE c.id = p.origem_centro_id AND fn_estabelecimento_fiscal(c.id) = (( SELECT cs.id
                           FROM centro_distribuicao cs
                          WHERE cs.codigo = 'SITE-SP'::text))))
        ), ultimo AS (
         SELECT u.id AS pedido_id,
            e.tipo_evento,
            e.criado_em,
            e.metadata
           FROM universo u
             LEFT JOIN LATERAL ( SELECT pedido_eventos.tipo_evento,
                    pedido_eventos.criado_em,
                    pedido_eventos.metadata
                   FROM pedido_eventos
                  WHERE pedido_eventos.pedido_id = u.id AND pedido_eventos.tipo_evento ~~ 'mesa_%'::text AND (pedido_eventos.tipo_evento <> 'mesa_documentos_ok'::text OR (pedido_eventos.metadata ->> 'modal'::text) = fn_mesa_sp_modal_do_pedido(u.id) AND pedido_eventos.criado_em > COALESCE(( SELECT max(mt.criado_em) AS max
                           FROM pedido_eventos mt
                          WHERE mt.pedido_id = u.id AND (mt.tipo_evento = ANY (ARRAY['mesa_embalado'::text, 'mesa_modal_trocado'::text]))), '-infinity'::timestamp with time zone)) AND (pedido_eventos.tipo_evento <> ALL (ARRAY['mesa_rastreio_registrado'::text, 'mesa_modal_trocado'::text, 'mesa_postagem_agencia'::text, 'mesa_rastreio_substituido'::text]))
                  ORDER BY pedido_eventos.criado_em DESC
                 LIMIT 1) e ON true
        ), derivado AS (
         SELECT u.id,
            u.id_externo,
            u.estagio,
            u.canal,
            u.valor_liquido,
            u.recebido_em,
            u.endereco_entrega,
            u.parceiro_id,
            u.cliente_nome_snapshot,
            u.origem_centro_id,
            ul.tipo_evento AS ultimo_evento,
            ul.criado_em AS ultimo_evento_em,
                CASE
                    WHEN u.estagio = 'pre_separacao'::text THEN 'fila'::text
                    WHEN u.estagio = 'pre_faturamento'::text THEN 'aguardando_nf'::text
                    WHEN u.estagio = 'faturado'::text THEN
                    CASE
                        WHEN ul.tipo_evento = 'mesa_documentos_ok'::text THEN 'nf_emitida'::text
                        ELSE 'documentos'::text
                    END
                    WHEN ul.tipo_evento = 'mesa_documentos_ok'::text THEN 'despacho'::text
                    WHEN ul.tipo_evento = 'mesa_movido'::text THEN ul.metadata ->> 'para'::text
                    WHEN ul.tipo_evento = 'mesa_embalado'::text AND u.canal = 'interno'::text THEN
                    CASE
                        WHEN (EXISTS ( SELECT 1
                           FROM nfs_emitidas nfr
                          WHERE nfr.pedido_venda_id = u.id AND nfr.tipo = 'saida'::text AND nfr.situacao = 'autorizada'::text)) THEN 'entrega'::text
                        ELSE 'aguardando_nf'::text
                    END
                    WHEN ul.tipo_evento = 'mesa_embalado'::text THEN 'documentos'::text
                    WHEN ul.tipo_evento = 'mesa_conferencia_ok'::text THEN
                    CASE
                        WHEN u.canal = 'interno'::text THEN
                        CASE
                            WHEN fn_ti_exige_nf(u.id) THEN 'embalagem'::text
                            ELSE 'entrega'::text
                        END
                        ELSE 'embalagem'::text
                    END
                    WHEN ul.tipo_evento = 'mesa_conferencia_iniciada'::text THEN 'conferencia'::text
                    WHEN ul.tipo_evento = 'mesa_aguardando_item'::text THEN 'aguardando_item'::text
                    ELSE 'separacao'::text
                END AS etapa,
                CASE
                    WHEN u.estagio = 'pre_separacao'::text THEN COALESCE(( SELECT max(pedido_eventos.criado_em) AS max
                       FROM pedido_eventos
                      WHERE pedido_eventos.pedido_id = u.id AND (pedido_eventos.tipo_evento = ANY (ARRAY['roteado_mesa_sp'::text, 'mesa_devolvido_fila'::text]))), u.recebido_em)
                    WHEN u.estagio = 'faturado'::text AND ul.tipo_evento <> 'mesa_documentos_ok'::text THEN COALESCE(( SELECT max(pedido_eventos.criado_em) AS max
                       FROM pedido_eventos
                      WHERE pedido_eventos.pedido_id = u.id AND pedido_eventos.estagio_novo = 'faturado'::text), ( SELECT max(COALESCE(nfs_emitidas.autorizada_em, nfs_emitidas.emitida_em)) AS max
                       FROM nfs_emitidas
                      WHERE nfs_emitidas.pedido_venda_id = u.id AND nfs_emitidas.situacao = 'autorizada'::text), ul.criado_em, u.recebido_em)
                    ELSE COALESCE(ul.criado_em, ( SELECT max(pedido_eventos.criado_em) AS max
                       FROM pedido_eventos
                      WHERE pedido_eventos.pedido_id = u.id AND pedido_eventos.estagio_novo = 'em_separacao'::text), u.recebido_em)
                END AS entrou_em
           FROM universo u
             JOIN ultimo ul ON ul.pedido_id = u.id
        )
 SELECT d.id AS pedido_id,
    d.id_externo,
    d.canal,
    d.estagio,
    d.valor_liquido,
    d.recebido_em,
    d.endereco_entrega,
    COALESCE(NULLIF(TRIM(BOTH FROM d.cliente_nome_snapshot), ''::text), NULLIF(TRIM(BOTH FROM pc.nome_fantasia), ''::text), NULLIF(TRIM(BOTH FROM pc.razao_social), ''::text)) AS cliente_nome,
    d.etapa,
    et.ordem AS etapa_ordem,
    et.rotulo AS etapa_rotulo,
    et.limite_min,
    d.entrou_em,
    (EXTRACT(epoch FROM now() - d.entrou_em) / 60::numeric)::integer AS minutos_parado,
    et.limite_min IS NOT NULL AND (now() - d.entrou_em) > make_interval(mins => et.limite_min) AND NOT (pix.agendado_para IS NOT NULL AND pix.agendado_para > (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date AND pix.agendamento_liberado_em IS NULL) AS estourou_limite,
    d.ultimo_evento,
    d.ultimo_evento_em,
    ( SELECT min(pedido_eventos.criado_em) AS min
           FROM pedido_eventos
          WHERE pedido_eventos.pedido_id = d.id AND pedido_eventos.tipo_evento = 'mesa_separacao_iniciada'::text) AS puxado_em,
    ( SELECT max(pedido_eventos.criado_em) AS max
           FROM pedido_eventos
          WHERE pedido_eventos.pedido_id = d.id AND pedido_eventos.tipo_evento = 'mesa_conferencia_ok'::text) AS conferido_em,
    ( SELECT max(pedido_eventos.criado_em) AS max
           FROM pedido_eventos
          WHERE pedido_eventos.pedido_id = d.id AND pedido_eventos.tipo_evento = 'mesa_embalado'::text) AS embalado_em,
    cdq.codigo AS cd_codigo,
    cdq.rotulo_curto AS cd_rotulo,
    fn_mesa_sp_servico_correios(d.id) ->> 'servico'::text AS servico_correios,
    (fn_mesa_sp_servico_correios(d.id) ->> 'frete_cliente_valor'::text)::numeric AS frete_cliente_valor,
    (fn_mesa_sp_servico_correios(d.id) ->> 'frete_gratis'::text)::boolean AS frete_gratis,
    pix.instrucao_expedicao,
    pix.instrucao_expedicao_lida_em,
    pix.instrucao_expedicao IS NOT NULL AND pix.instrucao_expedicao_lida_em IS NULL AS instrucao_pendente,
    fn_ti_exige_nf(d.id) AS ti_exige_nf,
    pix.agendado_para,
    pix.agendado_para IS NOT NULL AND pix.agendado_para > (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date AND pix.agendamento_liberado_em IS NULL AS postagem_bloqueada,
    pix.agendado_para IS NOT NULL AND NOT (pix.agendado_para > (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date AND pix.agendamento_liberado_em IS NULL) AS liberado_para_postar,
        CASE
            WHEN d.etapa = 'aguardando_item'::text THEN espera.metadata -> 'itens'::text
            ELSE NULL::jsonb
        END AS itens_faltando,
        CASE
            WHEN d.etapa = 'aguardando_item'::text AND jsonb_array_length(COALESCE(espera.metadata -> 'itens'::text, '[]'::jsonb)) > 0 THEN NOT (EXISTS ( SELECT 1
               FROM jsonb_array_elements(espera.metadata -> 'itens'::text) i(value)
                 LEFT JOIN vw_estoque_centro ec ON ec.sku = (i.value ->> 'sku'::text) AND ec.centro_id = d.origem_centro_id
              WHERE ec.fisico_sadio IS NULL OR (i.value ->> 'fisico_no_cd_no_registro'::text) IS NULL OR ec.fisico_sadio <= ((i.value ->> 'fisico_no_cd_no_registro'::text)::numeric)))
            ELSE false
        END AS item_pode_ter_chegado,
    fn_mesa_sp_modal_do_pedido(d.id) AS modal_efetivo
   FROM derivado d
     LEFT JOIN LATERAL ( SELECT e.metadata
           FROM pedido_eventos e
          WHERE e.pedido_id = d.id AND e.tipo_evento = 'mesa_aguardando_item'::text
          ORDER BY e.criado_em DESC, e.id DESC
         LIMIT 1) espera ON true
     JOIN pedidos pix ON pix.id = d.id
     LEFT JOIN centro_distribuicao cdq ON cdq.id = d.origem_centro_id
     LEFT JOIN parceiros_comerciais pc ON pc.id = d.parceiro_id
     LEFT JOIN mesa_sp_etapa et ON et.canal = d.canal AND et.codigo = d.etapa;