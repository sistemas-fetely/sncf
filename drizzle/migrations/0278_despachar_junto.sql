SET LOCAL lock_timeout = '3s';
-- DESPACHAR-JUNTO (10/12/2026, Flávio): pedidos da mesma cliente para o mesmo endereço saem numa caixa só,
-- com 1 etiqueta e 1 bipe; cada pedido mantém a própria NF.

-- 1) Chave de endereço de expedição (CEP só dígitos | número; retirada = retirada|CD).
CREATE OR REPLACE FUNCTION public.fn_pedido_chave_expedicao(p_endereco jsonb, p_centro_id uuid)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN lower(btrim(coalesce(p_endereco->>'modal',''))) IN ('retirada','balcao')
      THEN 'retirada|' || coalesce(p_centro_id::text, 'xpm-sc')
    WHEN nullif(regexp_replace(coalesce(p_endereco->>'cep',''), '\D', '', 'g'), '') IS NULL THEN NULL
    ELSE regexp_replace(p_endereco->>'cep', '\D', '', 'g') || '|' || lower(btrim(coalesce(p_endereco->>'numero','')))
  END
$$;

-- 2) Conjunto de despacho: o guia leva a etiqueta; os irmãos vão "junto com" ele.
CREATE TABLE public.pedido_despacho_conjunto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_guia_id uuid NOT NULL REFERENCES public.pedidos(id),
  pedido_id uuid NOT NULL REFERENCES public.pedidos(id),
  criado_em timestamptz NOT NULL DEFAULT now(),
  criado_por uuid DEFAULT auth.uid(),
  desfeito_em timestamptz,
  desfeito_por uuid,
  motivo text,
  CONSTRAINT pedido_despacho_conjunto_nao_proprio CHECK (pedido_id <> pedido_guia_id)
);
-- Um pedido só pode estar num conjunto vivo; conjunto desfeito fica como histórico.
CREATE UNIQUE INDEX pedido_despacho_conjunto_pedido_vivo_uq ON public.pedido_despacho_conjunto (pedido_id) WHERE desfeito_em IS NULL;
CREATE INDEX pedido_despacho_conjunto_guia_idx ON public.pedido_despacho_conjunto (pedido_guia_id) WHERE desfeito_em IS NULL;
GRANT SELECT ON public.pedido_despacho_conjunto TO authenticated;
GRANT ALL ON public.pedido_despacho_conjunto TO service_role;
ALTER TABLE public.pedido_despacho_conjunto ENABLE ROW LEVEL SECURITY;
CREATE POLICY pedido_despacho_conjunto_leitura ON public.pedido_despacho_conjunto FOR SELECT TO authenticated USING (true);

-- 3) Irmãos de expedição.
CREATE OR REPLACE VIEW public.vw_pedido_irmao_expedicao WITH (security_invoker = true) AS
WITH base AS (
  SELECT p.id, p.id_externo, p.estagio, p.parceiro_id, p.origem_centro_id,
         public.fn_pedido_chave_expedicao(p.endereco_entrega, p.origem_centro_id) AS chave,
         (f.status = 'aguardando_destino' OR (f.pedido_id IS NULL AND p.origem_centro_id IS NULL)) AS cd_pendente,
         coalesce(cd.codigo, 'XPM-SC') AS cd_codigo,
         (SELECT e.tipo_evento || '|' || coalesce(e.metadata->>'para','')
            FROM pedido_eventos e
           WHERE e.pedido_id = p.id AND e.tipo_evento LIKE 'mesa\_%'
             AND e.tipo_evento NOT IN ('mesa_rastreio_registrado','mesa_modal_trocado','mesa_postagem_agencia','mesa_rastreio_substituido')
           ORDER BY e.criado_em DESC, e.id DESC LIMIT 1) AS ultimo_mesa
    FROM pedidos p
    LEFT JOIN LATERAL (SELECT f1.status, f1.pedido_id FROM bling_pedido_fila_b2c f1 WHERE f1.pedido_id = p.id ORDER BY f1.criado_em DESC NULLS LAST LIMIT 1) f ON true
    LEFT JOIN centro_distribuicao cd ON cd.id = p.origem_centro_id
   WHERE p.canal IN ('B2C','B2B')
     AND p.cancelado_em IS NULL AND p.entregue_em IS NULL AND p.encerrado_em IS NULL AND p.consolidado_em_pedido_id IS NULL
     AND p.parceiro_id IS NOT NULL
     AND coalesce(p.recebido_via,'') <> 'marketplace'
     AND p.estagio IN ('recebido','aguardando_pagamento','cobranca','aguardando_estoque','pre_faturamento','pre_separacao','em_separacao','faturado')
     AND NOT EXISTS (SELECT 1 FROM pedido_eventos d WHERE d.pedido_id = p.id AND d.tipo_evento = 'mesa_despachado')
), b AS (
  SELECT base.*,
         CASE split_part(ultimo_mesa, '|', 1)
           WHEN 'mesa_documentos_ok' THEN 'despacho'
           WHEN 'mesa_embalado' THEN 'documentos'
           WHEN 'mesa_conferencia_ok' THEN 'embalagem'
           WHEN 'mesa_conferencia_iniciada' THEN 'conferencia'
           WHEN 'mesa_aguardando_item' THEN 'aguardando_item'
           WHEN 'mesa_separacao_iniciada' THEN 'separacao'
           WHEN 'mesa_movido' THEN nullif(split_part(ultimo_mesa, '|', 2), '')
           ELSE CASE WHEN estagio IN ('pre_separacao','em_separacao') THEN 'fila' END
         END AS etapa_mesa,
         (SELECT c.pedido_guia_id FROM pedido_despacho_conjunto c WHERE c.pedido_id = base.id AND c.desfeito_em IS NULL) AS junto_com_guia_id
    FROM base WHERE chave IS NOT NULL
)
SELECT a.id AS pedido_id,
       a.parceiro_id::text || '|' || a.chave AS chave_grupo,
       count(*)::int AS qtd_irmaos,
       jsonb_agg(jsonb_build_object(
         'pedido_id', o.id, 'id_externo', o.id_externo, 'estagio', o.estagio, 'etapa_mesa', o.etapa_mesa,
         'cd_codigo', CASE WHEN o.cd_pendente THEN NULL ELSE o.cd_codigo END, 'cd_escolhido', NOT o.cd_pendente,
         'junto_com_guia_id', o.junto_com_guia_id) ORDER BY o.id_externo) AS irmaos,
       a.junto_com_guia_id,
       (SELECT g.id_externo FROM pedidos g WHERE g.id = a.junto_com_guia_id) AS junto_com_guia_externo
  FROM b a
  JOIN b o ON o.parceiro_id = a.parceiro_id AND o.chave = a.chave AND o.id <> a.id
          AND (a.cd_pendente OR o.cd_pendente OR a.cd_codigo = o.cd_codigo)
 GROUP BY a.id, a.parceiro_id, a.chave, a.junto_com_guia_id;
GRANT SELECT ON public.vw_pedido_irmao_expedicao TO authenticated, service_role;

-- 4) CD do irmão com CD escolhido (sugestão na entrada; a escolha continua humana).
CREATE OR REPLACE FUNCTION public.fn_pedido_irmao_cd(p_pedido_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('cd_codigo', i->>'cd_codigo', 'id_externo', i->>'id_externo', 'pedido_id', i->>'pedido_id')
    FROM public.vw_pedido_irmao_expedicao v, jsonb_array_elements(v.irmaos) i
   WHERE v.pedido_id = p_pedido_id AND (i->>'cd_escolhido')::boolean AND i->>'cd_codigo' IS NOT NULL
   ORDER BY i->>'id_externo' LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.fn_pedido_irmao_cd(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_irmao_cd(uuid) TO authenticated, service_role;

-- 5) Trava: irmão embalado junto não age sozinho.
CREATE OR REPLACE FUNCTION public.fn_despacho_conjunto_trava_irmao(p_pedido_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_guia text;
BEGIN
  SELECT g.id_externo INTO v_guia FROM pedido_despacho_conjunto c JOIN pedidos g ON g.id = c.pedido_guia_id
   WHERE c.pedido_id = p_pedido_id AND c.desfeito_em IS NULL;
  IF v_guia IS NOT NULL THEN
    RAISE EXCEPTION 'Este pedido vai junto com %: siga pelo pedido-guia (ou desfaça o conjunto).', v_guia;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_despacho_conjunto_trava_irmao(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_despacho_conjunto_trava_irmao(uuid) TO authenticated, service_role;

-- 6) Propagação do despacho do guia aos irmãos.
CREATE OR REPLACE FUNCTION public.fn_despacho_conjunto_propagar(p_guia_id uuid, p_modal text, p_referencia text, p_executor text, p_origem text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_sem boolean; v_guia text; v_n int := 0;
BEGIN
  SELECT id_externo INTO v_guia FROM pedidos WHERE id = p_guia_id;
  SELECT coalesce(sem_despacho, false) INTO v_sem FROM b2c_modal_entrega WHERE codigo = p_modal;
  FOR r IN SELECT p.id, p.estagio FROM pedido_despacho_conjunto c JOIN pedidos p ON p.id = c.pedido_id
            WHERE c.pedido_guia_id = p_guia_id AND c.desfeito_em IS NULL
              AND p.estagio NOT IN ('entregue','cancelado','em_transporte') FOR UPDATE OF p LOOP
    IF v_sem THEN
      UPDATE pedidos SET estagio = 'entregue', entregue_em = now(), entregue_metodo = 'despacho_conjunto',
             entregue_motivo = format('Retirado junto com %s por %s', v_guia, p_referencia), area_atual = 'nenhuma', proxima_acao = NULL
       WHERE id = r.id;
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
      VALUES (r.id, 'entregue', r.estagio, 'entregue', format('Retirado junto com %s por %s', v_guia, p_referencia),
              jsonb_build_object('origem','despacho_conjunto','despacho_conjunto_guia',p_guia_id,'auth_uid',auth.uid()), false, 'humano', 'mesa_sp');
    ELSE
      UPDATE pedidos SET estagio = 'em_transporte' WHERE id = r.id;
    END IF;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (r.id, 'mesa_despachado', r.estagio, CASE WHEN v_sem THEN 'entregue' ELSE 'em_transporte' END,
            format('Mesa SP: despachado junto com %s%s.', v_guia, CASE WHEN p_referencia IS NOT NULL THEN ' — ref ' || p_referencia ELSE '' END),
            jsonb_build_object('modal', p_modal, 'executor', p_executor, 'referencia', p_referencia, 'despacho_conjunto_guia', p_guia_id,
                               'origem', p_origem, 'auth_uid', auth.uid()),
            p_origem <> 'mesa_sp', CASE WHEN p_origem = 'mesa_sp' THEN 'humano' ELSE 'sistema' END, p_origem);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_despacho_conjunto_propagar(uuid,text,text,text,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_despacho_conjunto_propagar(uuid,text,text,text,text) TO service_role;

-- 7) Desfazer o conjunto antes do despacho: o irmão volta para a Embalagem.
CREATE OR REPLACE FUNCTION public.fn_mesa_sp_desfazer_conjunto(p_pedido_id uuid, p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_n int := 0; v_motivo text := nullif(btrim(coalesce(p_motivo,'')), '');
BEGIN
  IF coalesce(auth.role(), '') IN ('anon','authenticated') AND NOT public.usuario_tem_acao('acao.expedicao_sp_operar') THEN
    RAISE EXCEPTION 'Sem permissão para esta ação (acao.expedicao_sp_operar).' USING ERRCODE = '42501';
  END IF;
  IF v_motivo IS NULL THEN RAISE EXCEPTION 'Informe o motivo para desfazer o despacho conjunto.'; END IF;
  FOR r IN SELECT c.id, c.pedido_id, c.pedido_guia_id, g.id_externo AS guia FROM pedido_despacho_conjunto c JOIN pedidos g ON g.id = c.pedido_guia_id
            WHERE c.desfeito_em IS NULL AND (c.pedido_id = p_pedido_id OR c.pedido_guia_id = p_pedido_id) FOR UPDATE OF c LOOP
    IF EXISTS (SELECT 1 FROM pedido_eventos e WHERE e.pedido_id = r.pedido_guia_id AND e.tipo_evento = 'mesa_despachado'
                AND e.criado_em > (SELECT max(x.criado_em) FROM pedido_eventos x WHERE x.pedido_id = r.pedido_guia_id AND x.tipo_evento = 'mesa_embalado')) THEN
      RAISE EXCEPTION '% já foi despachado — o conjunto não pode mais ser desfeito.', r.guia;
    END IF;
    UPDATE pedido_despacho_conjunto SET desfeito_em = now(), desfeito_por = auth.uid(), motivo = v_motivo WHERE id = r.id;
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    VALUES (r.pedido_id, 'mesa_conferencia_ok', format('Mesa SP: saiu da caixa do %s e voltou para a Embalagem — %s', r.guia, v_motivo),
            jsonb_build_object('origem','desfazer_despacho_conjunto','despacho_conjunto_guia',r.pedido_guia_id,'motivo',v_motivo,'auth_uid',auth.uid()),
            false, 'humano', 'mesa_sp');
    v_n := v_n + 1;
  END LOOP;
  IF v_n = 0 THEN RAISE EXCEPTION 'Pedido não está em despacho conjunto.'; END IF;
  RETURN jsonb_build_object('ok', true, 'desfeitos', v_n);
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_mesa_sp_desfazer_conjunto(uuid,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_mesa_sp_desfazer_conjunto(uuid,text) TO authenticated, service_role;


-- 8) Rastreio herdado do guia (coluna herdado_de).
CREATE OR REPLACE VIEW public.vw_pedido_rastreio_vigente WITH (security_invoker = true) AS
WITH proprio AS (
SELECT id,
    pedido_id,
    codigo_rastreio,
    servico,
    status_atual,
    data_ultima_atualizacao,
    entregue,
    eventos,
    criado_em,
    atualizado_em,
    previsao_entrega,
    estado_canonico,
    entregue_fonte,
    entregue_confirmado_em
   FROM pedido_rastreamento r
  WHERE NOT (EXISTS ( SELECT 1
           FROM devolucao d
          WHERE d.desfecho = 'reenvio'::text AND d.reenvio_em IS NOT NULL AND (d.pedido_id::text = r.pedido_id::text OR (EXISTS ( SELECT 1
                   FROM shopify_pedidos sp
                  WHERE sp.shopify_id = d.shopify_pedido_id AND (sp.wns_pedido_id = r.pedido_id::text OR sp.tracking_number = r.codigo_rastreio)))) AND NOT COALESCE(r.criado_em > d.reenvio_em, false)))
)
SELECT proprio.*, NULL::uuid AS herdado_de FROM proprio
UNION ALL
SELECT g.id, c.pedido_id, g.codigo_rastreio, g.servico, g.status_atual, g.data_ultima_atualizacao, g.entregue, g.eventos, g.criado_em,
       g.atualizado_em, g.previsao_entrega, g.estado_canonico, g.entregue_fonte, g.entregue_confirmado_em, c.pedido_guia_id
  FROM proprio g JOIN public.pedido_despacho_conjunto c ON c.pedido_guia_id = g.pedido_id AND c.desfeito_em IS NULL;

-- 9) Embalar (p_junto_com), Documentos/Despacho do guia e sugestão de CD: editados por âncora sobre o corpo vigente.

DO $do$
DECLARE d text := pg_get_functiondef('public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'::regprocedure);
BEGIN
  IF position($r$p_caixa_dim jsonb DEFAULT NULL::jsonb)$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'; END IF;
  d := replace(d, $r$p_caixa_dim jsonb DEFAULT NULL::jsonb)$r$, $r$p_caixa_dim jsonb DEFAULT NULL::jsonb, p_junto_com uuid[] DEFAULT NULL::uuid[])$r$);
  IF position($r$  v_nf_vigente text;
BEGIN$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'; END IF;
  d := replace(d, $r$  v_nf_vigente text;
BEGIN$r$, $r$  v_nf_vigente text;
  v_junto uuid[];
  v_irmao record;
  v_guia_ext text;
BEGIN$r$);
  IF position($r$  PERFORM 1 FROM public.pedidos WHERE id=p_pedido_id FOR UPDATE;
$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'; END IF;
  d := replace(d, $r$  PERFORM 1 FROM public.pedidos WHERE id=p_pedido_id FOR UPDATE;
$r$, $r$  PERFORM 1 FROM public.pedidos WHERE id=p_pedido_id FOR UPDATE;
  -- DESPACHAR-JUNTO (10/12/2026): irmão embalado junto segue o pedido-guia.
  PERFORM public.fn_despacho_conjunto_trava_irmao(p_pedido_id);
$r$);
  IF position($r$
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'mesa_embalado',$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'; END IF;
  d := replace(d, $r$
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'mesa_embalado',$r$, $r$
  -- DESPACHAR-JUNTO (10/12/2026): 1 caixa para pedidos irmãos (mesma cliente, mesmo endereço, mesmo CD).
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO v_junto FROM unnest(coalesce(p_junto_com, '{}'::uuid[])) x WHERE x IS NOT NULL AND x <> p_pedido_id;
  IF cardinality(v_junto) > 0 THEN
    IF coalesce(auth.role(), '') IN ('anon','authenticated') AND NOT public.usuario_tem_acao('acao.expedicao_sp_operar') THEN
      RAISE EXCEPTION 'Sem permissão para esta ação (acao.expedicao_sp_operar).' USING ERRCODE = '42501';
    END IF;
    IF (SELECT canal FROM pedidos WHERE id = p_pedido_id) <> 'B2C' THEN
      RAISE EXCEPTION 'Embalar junto vale só para pedidos B2C.';
    END IF;
    SELECT id_externo INTO v_guia_ext FROM pedidos WHERE id = p_pedido_id;
    FOR v_irmao IN SELECT p.id, p.id_externo, p.canal, p.estagio, p.origem_centro_id FROM pedidos p WHERE p.id = ANY(v_junto) ORDER BY p.id_externo FOR UPDATE LOOP
      IF NOT EXISTS (SELECT 1 FROM public.vw_pedido_irmao_expedicao v, jsonb_array_elements(v.irmaos) i
                      WHERE v.pedido_id = p_pedido_id AND (i->>'pedido_id')::uuid = v_irmao.id) THEN
        RAISE EXCEPTION '% não é irmão de % (mesma cliente, mesmo endereço e mesmo CD).', v_irmao.id_externo, v_guia_ext;
      END IF;
      IF v_irmao.canal <> 'B2C' THEN RAISE EXCEPTION '%: embalar junto vale só para pedidos B2C.', v_irmao.id_externo; END IF;
      IF v_irmao.origem_centro_id IS DISTINCT FROM (SELECT origem_centro_id FROM pedidos WHERE id = p_pedido_id) THEN
        RAISE EXCEPTION '% está em outro CD.', v_irmao.id_externo; END IF;
      IF v_irmao.estagio <> 'em_separacao' THEN
        RAISE EXCEPTION '% ainda não está conferido (pedido em "%").', v_irmao.id_externo, v_irmao.estagio; END IF;
      PERFORM public.fn_mesa_sp_trava_cancelamento(v_irmao.id);
      PERFORM public.fn_mesa_sp_trava_edicao_loja(v_irmao.id);
      IF NOT EXISTS (SELECT 1 FROM pedido_eventos e WHERE e.pedido_id=v_irmao.id AND e.tipo_evento='mesa_conferencia_ok' AND e.criado_em > coalesce((SELECT max(x.criado_em) FROM public.pedido_eventos x WHERE x.pedido_id=v_irmao.id AND x.tipo_evento IN ('mesa_aguardando_item','mesa_item_chegou')), '-infinity'))
         OR (SELECT e.tipo_evento FROM pedido_eventos e WHERE e.pedido_id=v_irmao.id AND e.tipo_evento LIKE 'mesa\_%' AND e.tipo_evento NOT IN ('mesa_rastreio_registrado','mesa_modal_trocado','mesa_postagem_agencia','mesa_rastreio_substituido') ORDER BY e.criado_em DESC, e.id DESC LIMIT 1) <> 'mesa_conferencia_ok' THEN
        RAISE EXCEPTION '% precisa estar conferido e na Embalagem para ir junto.', v_irmao.id_externo;
      END IF;
      IF EXISTS (SELECT 1 FROM pedido_despacho_conjunto c WHERE c.desfeito_em IS NULL AND (c.pedido_id = v_irmao.id OR c.pedido_guia_id = v_irmao.id)) THEN
        RAISE EXCEPTION '% já está em outro despacho conjunto.', v_irmao.id_externo; END IF;
      INSERT INTO pedido_despacho_conjunto (pedido_guia_id, pedido_id, criado_por) VALUES (p_pedido_id, v_irmao.id, auth.uid());
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
      VALUES (v_irmao.id, 'mesa_embalado', format('Mesa SP: embalado junto com %s (mesma caixa, modal %s).', v_guia_ext, p_modal),
              jsonb_build_object('modal', p_modal, 'volumes', 0, 'peso_kg', NULL, 'caixa', NULL, 'despacho_conjunto_guia', p_pedido_id,
                                 'despacho_conjunto_guia_externo', v_guia_ext, 'auth_uid', auth.uid()),
              false, 'humano', 'mesa_sp');
      DELETE FROM b2c_embalagem_marcacao WHERE pedido_id = v_irmao.id;
    END LOOP;
  END IF;

  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'mesa_embalado',$r$);
  IF position($r$'caixa', p_caixa_codigo, 'caixa_dim', v_dim, 'rotina', v_marcados, 'auth_uid',auth.uid())$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)'; END IF;
  d := replace(d, $r$'caixa', p_caixa_codigo, 'caixa_dim', v_dim, 'rotina', v_marcados, 'auth_uid',auth.uid())$r$, $r$'caixa', p_caixa_codigo, 'caixa_dim', v_dim, 'rotina', v_marcados, 'auth_uid',auth.uid())
                             || CASE WHEN cardinality(v_junto) > 0 THEN jsonb_build_object('despacho_conjunto_guia', p_pedido_id, 'despacho_conjunto_irmaos', to_jsonb(v_junto)) ELSE '{}'::jsonb END$r$);
  EXECUTE 'DROP FUNCTION public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb)';
  EXECUTE d;
END $do$;

DO $do$
DECLARE d text := pg_get_functiondef('public.fn_mesa_sp_documentos_ok(uuid)'::regprocedure);
BEGIN
  IF position($r$declare v_faltando text; v_modal text; v_snapshot jsonb;
begin
$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_documentos_ok(uuid)'; END IF;
  d := replace(d, $r$declare v_faltando text; v_modal text; v_snapshot jsonb;
begin
$r$, $r$declare v_faltando text; v_modal text; v_snapshot jsonb; v_sem_nf text; v_irmao record;
begin
  perform public.fn_despacho_conjunto_trava_irmao(p_pedido_id); -- DESPACHAR-JUNTO (10/12/2026)
$r$);
  IF position($r$  select coalesce(jsonb_agg($r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_documentos_ok(uuid)'; END IF;
  d := replace(d, $r$  select coalesce(jsonb_agg($r$, $r$  -- DESPACHAR-JUNTO: cada irmão da caixa precisa da própria NF autorizada.
  select string_agg(p.id_externo, ', ' order by p.id_externo) into v_sem_nf
    from pedido_despacho_conjunto c join pedidos p on p.id = c.pedido_id
   where c.pedido_guia_id = p_pedido_id and c.desfeito_em is null and p.canal = 'B2C'
     and not exists (select 1 from nfs_emitidas n where n.pedido_venda_id = p.id and n.tipo = 'saida' and n.situacao = 'autorizada'
                       and n.substituida_por_nf_id is null and n.anulada_por_devolucao_em is null);
  if v_sem_nf is not null then raise exception 'Despacho conjunto: sem NF autorizada em %.', v_sem_nf; end if;
  select coalesce(jsonb_agg($r$);
  IF position($r$  delete from mesa_sp_documento_marcacao where pedido_id = p_pedido_id;
$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_documentos_ok(uuid)'; END IF;
  d := replace(d, $r$  delete from mesa_sp_documento_marcacao where pedido_id = p_pedido_id;
$r$, $r$  delete from mesa_sp_documento_marcacao where pedido_id = p_pedido_id;
  for v_irmao in select c.pedido_id from pedido_despacho_conjunto c where c.pedido_guia_id = p_pedido_id and c.desfeito_em is null loop
    insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, ator_tipo, ator_origem)
    values (v_irmao.pedido_id, 'mesa_documentos_ok',
            format('Mesa SP: documentos conferidos junto com %s.', (select id_externo from pedidos where id = p_pedido_id)),
            jsonb_build_object('modal', public.fn_mesa_sp_modal_do_pedido(v_irmao.pedido_id), 'despacho_conjunto_guia', p_pedido_id, 'auth_uid', auth.uid()),
            false, 'humano', 'mesa_sp');
    delete from mesa_sp_documento_marcacao where pedido_id = v_irmao.pedido_id;
  end loop;
$r$);
  EXECUTE d;
END $do$;

DO $do$
DECLARE d text := pg_get_functiondef('public.fn_mesa_sp_despachar(uuid, text, text, text)'::regprocedure);
BEGIN
  IF position($r$  v_ref := nullif(btrim(coalesce(p_referencia,'')), '');
$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_despachar(uuid, text, text, text)'; END IF;
  d := replace(d, $r$  v_ref := nullif(btrim(coalesce(p_referencia,'')), '');
$r$, $r$  PERFORM public.fn_despacho_conjunto_trava_irmao(p_pedido_id); -- DESPACHAR-JUNTO (10/12/2026)
  v_ref := nullif(btrim(coalesce(p_referencia,'')), '');
$r$);
  IF position($r$  RETURN jsonb_build_object('ok', true, 'estagio', (SELECT estagio FROM pedidos WHERE id = p_pedido_id), 'referencia', v_ref);$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_despachar(uuid, text, text, text)'; END IF;
  d := replace(d, $r$  RETURN jsonb_build_object('ok', true, 'estagio', (SELECT estagio FROM pedidos WHERE id = p_pedido_id), 'referencia', v_ref);$r$, $r$  -- DESPACHAR-JUNTO: irmãos da caixa saem com o guia.
  PERFORM public.fn_despacho_conjunto_propagar(p_pedido_id, p_modal, v_ref, v_exec_codigo, 'mesa_sp');

  RETURN jsonb_build_object('ok', true, 'estagio', (SELECT estagio FROM pedidos WHERE id = p_pedido_id), 'referencia', v_ref);$r$);
  EXECUTE d;
END $do$;

DO $do$
DECLARE d text := pg_get_functiondef('public.fn_mesa_sp_despachar_por_rastreio(text)'::regprocedure);
BEGIN
  IF position($r$SELECT * INTO r FROM public.vw_pedido_rastreio_vigente WHERE codigo_rastreio = p_codigo;$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_despachar_por_rastreio(text)'; END IF;
  d := replace(d, $r$SELECT * INTO r FROM public.vw_pedido_rastreio_vigente WHERE codigo_rastreio = p_codigo;$r$, $r$SELECT * INTO r FROM public.vw_pedido_rastreio_vigente WHERE codigo_rastreio = p_codigo AND herdado_de IS NULL; -- DESPACHAR-JUNTO: só o dono do código$r$);
  IF position($r$  RETURN jsonb_build_object('ok', true, 'pedido_id', r.pedido_id,$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_mesa_sp_despachar_por_rastreio(text)'; END IF;
  d := replace(d, $r$  RETURN jsonb_build_object('ok', true, 'pedido_id', r.pedido_id,$r$, $r$  PERFORM public.fn_despacho_conjunto_propagar(r.pedido_id, v_modal, p_codigo, NULL, 'correios_rastreio');
  RETURN jsonb_build_object('ok', true, 'pedido_id', r.pedido_id,$r$);
  EXECUTE d;
END $do$;

DO $do$
DECLARE d text := pg_get_functiondef('public.fn_trg_shopify_pedido_enfileira_bling()'::regprocedure);
BEGIN
  IF position($r$  v_n int;
BEGIN$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_trg_shopify_pedido_enfileira_bling()'; END IF;
  d := replace(d, $r$  v_n int;
BEGIN$r$, $r$  v_n int;
  v_pedido_id uuid;
  v_irmao jsonb;
BEGIN$r$);
  IF position($r$  v_cd_sugerido := CASE WHEN v_tag_sp THEN 'SITE-SP' ELSE 'XPM-SC' END;
$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.fn_trg_shopify_pedido_enfileira_bling()'; END IF;
  d := replace(d, $r$  v_cd_sugerido := CASE WHEN v_tag_sp THEN 'SITE-SP' ELSE 'XPM-SC' END;
$r$, $r$  v_cd_sugerido := CASE WHEN v_tag_sp THEN 'SITE-SP' ELSE 'XPM-SC' END;

  -- DESPACHAR-JUNTO (10/12/2026): irmão (mesma cliente/endereço) com CD escolhido vence a tag; a regra por método continua mandando.
  SELECT p.id INTO v_pedido_id FROM pedidos p WHERE p.canal='B2C' AND p.id_externo = 'SHP-' || replace(NEW.order_name,'#','') LIMIT 1;
  IF v_pedido_id IS NOT NULL THEN
    BEGIN
      v_irmao := public.fn_pedido_irmao_cd(v_pedido_id);
      IF v_irmao->>'cd_codigo' IS NOT NULL THEN v_cd_sugerido := v_irmao->>'cd_codigo'; END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'fn_pedido_irmao_cd falhou: %', SQLERRM;
    END;
  END IF;
$r$);
  EXECUTE d;
END $do$;

DO $do$
DECLARE d text := 'CREATE OR REPLACE VIEW public.vw_b2c_sugestao_cd WITH (security_invoker = true) AS ' || pg_get_viewdef('public.vw_b2c_sugestao_cd'::regclass, true);
BEGIN
  IF position($r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido
           FROM bling_pedido_fila_b2c f$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.vw_b2c_sugestao_cd'; END IF;
  d := replace(d, $r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido
           FROM bling_pedido_fila_b2c f$r$, $r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido,
            f.pedido_id
           FROM bling_pedido_fila_b2c f$r$);
  IF position($r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido,
            ( SELECT s.itens_sem_saldo$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.vw_b2c_sugestao_cd'; END IF;
  d := replace(d, $r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido,
            ( SELECT s.itens_sem_saldo$r$, $r$         SELECT f.shopify_pedido_id,
            f.order_name,
            f.cd_sugerido,
            f.pedido_id,
            ( SELECT s.itens_sem_saldo$r$);
  IF position($r$    saldo_por_cd
   FROM por_pedido$r$ in d) = 0 THEN RAISE EXCEPTION 'âncora ausente em public.vw_b2c_sugestao_cd'; END IF;
  d := replace(d, $r$    saldo_por_cd
   FROM por_pedido$r$, $r$    saldo_por_cd,
    irm.j ->> 'cd_codigo'::text AS cd_irmao,
    irm.j ->> 'id_externo'::text AS irmao_id_externo
   FROM por_pedido
     LEFT JOIN LATERAL ( SELECT public.fn_pedido_irmao_cd(por_pedido.pedido_id) AS j) irm ON true$r$);
  EXECUTE d;
END $do$;

REVOKE EXECUTE ON FUNCTION public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb, uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_mesa_sp_embalar(uuid, numeric, integer, text, jsonb, text, jsonb, uuid[]) TO authenticated, service_role;

-- 10) Entrega do guia propaga aos irmãos.
CREATE OR REPLACE FUNCTION public.fn_trg_rastreio_despacho_conjunto_entregue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_guia text; v_quando timestamptz;
BEGIN
  IF NOT coalesce(NEW.entregue, false) OR (TG_OP = 'UPDATE' AND coalesce(OLD.entregue, false)) THEN RETURN NEW; END IF;
  SELECT id_externo INTO v_guia FROM pedidos WHERE id = NEW.pedido_id;
  v_quando := coalesce(NEW.entregue_confirmado_em, NEW.data_ultima_atualizacao, now());
  FOR r IN SELECT p.id, p.estagio FROM pedido_despacho_conjunto c JOIN pedidos p ON p.id = c.pedido_id
            WHERE c.pedido_guia_id = NEW.pedido_id AND c.desfeito_em IS NULL AND p.estagio IN ('faturado','em_transporte') LOOP
    BEGIN
      PERFORM public.fn_transicionar_pedido(r.id, 'entregue', 'despacho_conjunto', 'Entregue junto com ' || v_guia,
        jsonb_build_object('origem','despacho_conjunto','despacho_conjunto_guia',NEW.pedido_id,'codigo_rastreio',NEW.codigo_rastreio), NULL);
      UPDATE pedidos SET entregue_em = v_quando, entregue_metodo = 'despacho_conjunto', area_atual = 'nenhuma', proxima_acao = NULL WHERE id = r.id;
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
      VALUES (r.id, 'entregue', 'Entrega confirmada junto com ' || v_guia || ' (' || NEW.codigo_rastreio || ')',
              jsonb_build_object('fonte','despacho_conjunto','despacho_conjunto_guia',NEW.pedido_id,'codigo_rastreio',NEW.codigo_rastreio), true);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
      VALUES (r.id, 'erro_automacao', 'Falha ao propagar entrega do despacho conjunto: ' || SQLERRM,
              jsonb_build_object('erro_origem','fn_trg_rastreio_despacho_conjunto_entregue','despacho_conjunto_guia',NEW.pedido_id), true);
    END;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_rastreio_despacho_conjunto_entregue ON public.pedido_rastreamento;
CREATE TRIGGER trg_rastreio_despacho_conjunto_entregue AFTER INSERT OR UPDATE OF entregue ON public.pedido_rastreamento
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_rastreio_despacho_conjunto_entregue();