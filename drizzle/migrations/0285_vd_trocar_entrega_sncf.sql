-- VD-TROCAR-ENTREGA-SNCF (10/12/2026, Flávio): no SNCF (Pedidos Site SP) entrega e instrução para expedição
-- ficam editáveis até o DESPACHO, mesmo com NF emitida. FOP continua com a janela de hoje.
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.vd_edicao_contexto_campo (
  contexto text NOT NULL CHECK (contexto IN ('sncf','fop')),
  campo text NOT NULL,
  rotulo text NOT NULL,
  limite text NOT NULL CHECK (limite IN ('despacho')),
  ativo boolean NOT NULL DEFAULT true,
  PRIMARY KEY (contexto, campo)
);
COMMENT ON TABLE public.vd_edicao_contexto_campo IS 'Campos da janela de edição VD com limite próprio por contexto (sncf/fop). Sem linha = janela padrão de vd_edicao_campo.';
ALTER TABLE public.vd_edicao_contexto_campo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vd_edicao_contexto_campo_leitura ON public.vd_edicao_contexto_campo;
CREATE POLICY vd_edicao_contexto_campo_leitura ON public.vd_edicao_contexto_campo FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.vd_edicao_contexto_campo FROM anon;
INSERT INTO public.vd_edicao_contexto_campo (contexto, campo, rotulo, limite) VALUES
  ('sncf','entrega','Entrega','despacho'),
  ('sncf','instrucao_expedicao','Instrução para expedição','despacho')
ON CONFLICT (contexto, campo) DO NOTHING;

-- Despacho válido: mesa_despachado não desfeito (mesma regra de fn_mesa_sp_trocar_modal, DESPACHO-DESFEITO 09/12/2026).
CREATE OR REPLACE FUNCTION public.fn_pedido_despacho_valido(p_pedido_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM pedido_eventos d WHERE d.pedido_id = p_pedido_id AND d.tipo_evento = 'mesa_despachado'
           AND NOT EXISTS (SELECT 1 FROM pedido_eventos u WHERE u.pedido_id = p_pedido_id AND u.tipo_evento = 'mesa_movido'
                            AND u.estagio_anterior = 'em_transporte' AND u.criado_em > d.criado_em));
$function$;

-- Fatos da janela (sem checagem de permissão; uso interno).
CREATE OR REPLACE FUNCTION public.fn_vd_janela_fatos(p_pedido_id uuid, p_contexto text DEFAULT 'fop')
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v record;
BEGIN
  IF p_contexto NOT IN ('sncf','fop') THEN RAISE EXCEPTION 'Contexto inválido: %', p_contexto USING ERRCODE = '22023'; END IF;
  SELECT p.id, p.id_externo, p.origem, p.estagio, p.cancelado_em, p.nf_numero, p.xpm_enviado_em, p.xpm_expedicao_codigo, p.regra_pagamento_id, p.despachado_em
    INTO v FROM pedidos p WHERE p.id = p_pedido_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.' USING ERRCODE = 'P0002'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Janela de edicao so vale para Pedidos Site SP.' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object(
    'pedido_id', v.id, 'id_externo', v.id_externo, 'estagio', v.estagio, 'contexto', p_contexto,
    'regra', (SELECT codigo FROM regras_pagamento_pedido WHERE id = v.regra_pagamento_id),
    'pago', EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL),
    'cancelado', v.cancelado_em IS NOT NULL,
    'devolucao_ativa', EXISTS (SELECT 1 FROM vd_devolucao WHERE pedido_id = v.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou')),
    'nf', v.nf_numero IS NOT NULL OR EXISTS (SELECT 1 FROM nfs_emitidas n WHERE n.pedido_venda_id = v.id AND n.tipo = 'saida'
                                              AND coalesce(n.situacao,'') NOT IN ('cancelada','denegada','rejeitada')),
    'xpm', v.xpm_expedicao_codigo IS NOT NULL OR v.xpm_enviado_em IS NOT NULL,
    'separacao_iniciada', EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v.id AND tipo_evento = 'mesa_separacao_iniciada'),
    'despachado', v.despachado_em IS NOT NULL OR public.fn_pedido_despacho_valido(v.id));
END $function$;
REVOKE ALL ON FUNCTION public.fn_vd_janela_fatos(uuid, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_pedido_despacho_valido(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_despacho_valido(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_vd_janela_decidir(p_fatos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 10/12/2026 VD-TROCAR-ENTREGA-SNCF: contexto (fatos.contexto, padrão 'fop'). Campos com linha em vd_edicao_contexto_campo
--   (limite 'despacho') ficam abertos até o despacho, mesmo com NF; cancelado, XPM, devolução e despacho bloqueiam.
DECLARE v_sit text; v_bloq text; v_campos jsonb := '{}'::jsonb; r record; v_motivo text; v_est text := p_fatos->>'estagio';
  v_ctx text := coalesce(nullif(p_fatos->>'contexto',''), 'fop'); v_bloq_desp text; v_perm boolean;
BEGIN
  v_sit := CASE
    WHEN p_fatos->>'regra' IN ('bonificacao','conta_corrente_socio') THEN 'sem_cobranca'
    WHEN coalesce((p_fatos->>'pago')::boolean, false) OR v_est NOT IN ('aguardando_pagamento','cobranca') THEN 'pago'
    ELSE 'aguardando' END;
  v_bloq := CASE
    WHEN coalesce((p_fatos->>'cancelado')::boolean, false) THEN 'Pedido cancelado.'
    WHEN coalesce((p_fatos->>'devolucao_ativa')::boolean, false) THEN 'Reembolso/devolução em andamento.'
    WHEN coalesce((p_fatos->>'nf')::boolean, false) THEN 'NF de saída já emitida — alteração só por cancelamento ou devolução.'
    WHEN coalesce((p_fatos->>'xpm')::boolean, false) THEN 'Pedido já foi para a XPM.'
    WHEN coalesce((p_fatos->>'separacao_iniciada')::boolean, false) THEN 'Separação já iniciada na Mesa SP.'
    WHEN v_est NOT IN ('aguardando_pagamento','cobranca','pre_faturamento','pre_separacao') THEN 'Pedido em ' || v_est || ' — fora da janela de edição.'
    END;
  FOR r IN SELECT campo, permitido, regra_valor, rotulo FROM vd_edicao_campo WHERE situacao_pagamento = v_sit AND ativo ORDER BY campo LOOP
    v_motivo := CASE
      WHEN v_bloq IS NOT NULL THEN v_bloq
      WHEN NOT r.permitido AND v_sit = 'pago' THEN 'Pedido pago: ' || lower(r.rotulo) || ' não muda (exige estorno).'
      WHEN NOT r.permitido AND v_sit = 'sem_cobranca' THEN 'Pedido sem cobrança (bonificação/sócio): ' || lower(r.rotulo) || ' não se aplica.'
      WHEN NOT r.permitido THEN r.rotulo || ': edição não permitida.'
      END;
    v_campos := v_campos || jsonb_build_object(r.campo, jsonb_build_object(
      'pode', v_bloq IS NULL AND r.permitido, 'motivo', v_motivo, 'regra_valor', r.regra_valor, 'rotulo', r.rotulo));
  END LOOP;

  v_bloq_desp := CASE
    WHEN coalesce((p_fatos->>'cancelado')::boolean, false) THEN 'Pedido cancelado.'
    WHEN coalesce((p_fatos->>'devolucao_ativa')::boolean, false) THEN 'Reembolso/devolução em andamento.'
    WHEN coalesce((p_fatos->>'xpm')::boolean, false) THEN 'Pedido já foi para a XPM.'
    WHEN coalesce((p_fatos->>'despachado')::boolean, false) THEN 'Pedido já despachado.'
    WHEN v_est IN ('em_transporte','entregue','cancelado') THEN 'Pedido em ' || v_est || ' — já saiu.'
    END;
  FOR r IN SELECT k.campo, k.rotulo, c.permitido, c.regra_valor FROM vd_edicao_contexto_campo k
             LEFT JOIN vd_edicao_campo c ON c.campo = k.campo AND c.situacao_pagamento = v_sit AND c.ativo
            WHERE k.contexto = v_ctx AND k.ativo AND k.limite = 'despacho' LOOP
    v_perm := coalesce(r.permitido, true);
    v_campos := v_campos || jsonb_build_object(r.campo, jsonb_build_object(
      'pode', v_bloq_desp IS NULL AND v_perm,
      'motivo', CASE WHEN v_bloq_desp IS NOT NULL THEN v_bloq_desp WHEN NOT v_perm THEN r.rotulo || ': edição não permitida.' END,
      'regra_valor', r.regra_valor, 'rotulo', r.rotulo, 'limite', 'despacho'));
  END LOOP;

  RETURN jsonb_build_object('pedido_id', p_fatos->'pedido_id', 'id_externo', p_fatos->>'id_externo', 'janela_aberta', v_bloq IS NULL,
    'motivo_bloqueio', v_bloq, 'situacao_pagamento', v_sit, 'campos', v_campos, 'contexto', v_ctx);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao_contexto(p_pedido_id uuid, p_contexto text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_gestao', auth.uid())
                                     OR public.tem_permissao('tela.venda_direta_novo', auth.uid())) THEN
    RAISE EXCEPTION 'Sem permissao para pedidos do Site SP.' USING ERRCODE = '42501'; END IF;
  RETURN public.fn_vd_janela_decidir(public.fn_vd_janela_fatos(p_pedido_id, p_contexto));
END $function$;

CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao(p_pedido_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 07/12/2026 VD-EDITAR-ATE-SEPARACAO: fonte unica da janela de edicao. 10/12/2026: contexto 'fop' (janela de sempre);
--   o SNCF usa fn_vd_permissoes_edicao_contexto(id, 'sncf').
BEGIN
  RETURN public.fn_vd_permissoes_edicao_contexto(p_pedido_id, 'fop');
END $function$;

CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao_lote_contexto(p_ids uuid[], p_contexto text)
 RETURNS TABLE(pedido_id uuid, permissoes jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p.id, public.fn_vd_permissoes_edicao_contexto(p.id, p_contexto)
    FROM pedidos p WHERE p.id = ANY(p_ids) AND p.origem = 'venda_direta';
$function$;
REVOKE ALL ON FUNCTION public.fn_vd_permissoes_edicao_contexto(uuid, text), public.fn_vd_permissoes_edicao_lote_contexto(uuid[], text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_permissoes_edicao_contexto(uuid, text), public.fn_vd_permissoes_edicao_lote_contexto(uuid[], text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_pedido_definir_instrucao_expedicao(p_pedido_id uuid, p_texto text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- 10/12/2026 VD-TROCAR-ENTREGA-SNCF: venda direta respeita a janela 'sncf' (até o despacho). O ciente zera pelo trigger.
declare v_antes text; v_novo text := nullif(trim(p_texto),''); v_origem text;
begin
  if auth.uid() is null then raise exception 'Sem usuário autenticado.'; end if;
  select instrucao_expedicao, origem into v_antes, v_origem from pedidos where id = p_pedido_id for update;
  if not found then raise exception 'Pedido % não existe.', p_pedido_id; end if;
  if v_origem = 'venda_direta' then
    perform public.fn_vd_exigir_campo_editavel(public.fn_vd_janela_decidir(public.fn_vd_janela_fatos(p_pedido_id, 'sncf')), 'instrucao_expedicao');
  end if;
  if v_antes is not distinct from v_novo then return jsonb_build_object('ok', true, 'mudou', false); end if;
  update pedidos set instrucao_expedicao = v_novo where id = p_pedido_id;
  insert into pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
  values (p_pedido_id, 'instrucao_expedicao_definida',
          case when v_novo is null then 'Instrução para expedição removida.' else 'Instrução para expedição: '||v_novo end,
          jsonb_build_object('antes', v_antes, 'depois', v_novo), false, auth.uid(), 'humano', 'pedido');
  return jsonb_build_object('ok', true, 'mudou', true);
end $function$;

CREATE OR REPLACE FUNCTION public.vd_trocar_entrega(p_pedido_id uuid, p_modo text, p_endereco jsonb DEFAULT NULL, p_motivo text DEFAULT NULL,
                                                    p_cotacao_id uuid DEFAULT NULL, p_simular boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
-- 10/12/2026 VD-TROCAR-ENTREGA-SNCF (Flávio): o comercial troca a entrega de um pedido do Site SP até o despacho,
--   mesmo com NF. Frete recalculado por fn_vd_calcular (só custo/serviço/prazo); TOTAL NÃO MUDA (D1): o frete novo
--   é absorvido pela Fetely. Avisa a Expedição pela instrução (ciente zerado). Só SNCF — nunca chamar do FOP.
DECLARE v_uid uuid := auth.uid(); v record; v_modo text := lower(btrim(coalesce(p_modo,''))); v_mm record; v_sem boolean;
  v_cli record; v_end jsonb; v_calc jsonb; v_new jsonb; v_custo numeric; v_ft text; v_de text; v_pp text; v_k text;
  v_centro record; v_motivo text := btrim(coalesce(p_motivo,'')); v_linha text; v_emb boolean; v_de_nome text; v_para_nome text;
BEGIN
  IF v_uid IS NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF v_uid IS NOT NULL AND NOT public.tem_permissao('tela.venda_direta_gestao', v_uid) THEN
    RAISE EXCEPTION 'Sem permissão para alterar a entrega de pedido do Site SP.' USING ERRCODE = '42501'; END IF;
  IF NOT p_simular AND length(v_motivo) < 5 THEN RAISE EXCEPTION 'Informe o motivo da troca de entrega (mínimo 5 caracteres).' USING ERRCODE = '22023'; END IF;

  SELECT p.* INTO v FROM pedidos p WHERE p.id = p_pedido_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Alterar entrega aqui só vale para Pedidos Site SP.' USING ERRCODE = '22023'; END IF;
  PERFORM public.fn_vd_exigir_campo_editavel(public.fn_vd_janela_decidir(public.fn_vd_janela_fatos(v.id, 'sncf')), 'entrega');

  SELECT m.modo, m.modal_codigo, e.nome, e.sem_despacho, e.exige_etiqueta_correios INTO v_mm
    FROM vd_modo_modal m JOIN b2c_modal_entrega e ON e.codigo = m.modal_codigo AND e.ativo WHERE m.modo = v_modo AND m.modo <> 'balcao';
  IF v_mm.modo IS NULL THEN RAISE EXCEPTION 'Modo de entrega inválido: %.', coalesce(nullif(v_modo,''),'(vazio)') USING ERRCODE = '22023'; END IF;
  v_sem := v_mm.sem_despacho;
  IF v_sem AND coalesce(v.valor_frete,0) > 0 THEN
    RAISE EXCEPTION 'Pedido % tem frete cobrado (R$ %): ir para retirada exige reembolso de frete (etapa 2).', v.id_externo, v.valor_frete USING ERRCODE = '22023'; END IF;

  SELECT c.codigo, coalesce(c.rotulo_curto, c.nome) AS rotulo INTO v_centro FROM centro_distribuicao c WHERE c.id = v.origem_centro_id;
  IF v_centro.codigo IS NULL THEN RAISE EXCEPTION 'Pedido % sem CD de expedição gravado — corrija o CD antes.', v.id_externo USING ERRCODE = '22023'; END IF;

  -- endereço: o que veio, senão o cadastro do cliente
  IF NOT v_sem THEN
    IF p_endereco IS NOT NULL AND nullif(btrim(coalesce(p_endereco->>'cep','')),'') IS NOT NULL THEN
      v_end := p_endereco;
    ELSE
      SELECT cep, logradouro, numero, endereco_complemento, bairro, cidade, uf INTO v_cli FROM parceiros_comerciais WHERE id = v.parceiro_id;
      v_end := jsonb_build_object('cep', v_cli.cep, 'logradouro', v_cli.logradouro, 'numero', v_cli.numero,
        'complemento', v_cli.endereco_complemento, 'bairro', v_cli.bairro, 'cidade', v_cli.cidade, 'uf', v_cli.uf);
    END IF;
    IF length(regexp_replace(coalesce(v_end->>'cep',''),'\D','','g')) <> 8 OR nullif(btrim(coalesce(v_end->>'logradouro','')),'') IS NULL
       OR nullif(btrim(coalesce(v_end->>'cidade','')),'') IS NULL OR nullif(btrim(coalesce(v_end->>'uf','')),'') IS NULL THEN
      RAISE EXCEPTION 'Endereço de entrega incompleto (CEP com 8 dígitos, logradouro, cidade e UF) — corrija o endereço ou o cadastro do cliente.' USING ERRCODE = '22023'; END IF;
  END IF;

  -- pré-postagem Correios viva bloqueia sair de Correios (mesma regra da Mesa)
  SELECT codigo_objeto INTO v_pp FROM correios_prepostagem WHERE pedido_id = v.id AND status <> 'cancelada';
  IF v_pp IS NOT NULL AND NOT v_mm.exige_etiqueta_correios THEN
    RAISE EXCEPTION 'Pedido tem pré-postagem Correios viva (%): cancele a etiqueta antes de trocar a entrega.', v_pp USING ERRCODE = '22023'; END IF;

  -- frete pelo motor da criação (só custo, serviço, prazo e cotação)
  v_calc := public.fn_vd_calcular('{}'::jsonb,
    (SELECT jsonb_agg(jsonb_build_object('sku', sku, 'quantidade', quantidade)) FROM pedido_itens WHERE pedido_id = v.id),
    jsonb_strip_nulls(jsonb_build_object('modo', v_modo, 'endereco', v_end, 'cotacao_id', p_cotacao_id, 'centro_codigo', v_centro.codigo,
      'transportadora_id', CASE WHEN v_end ? 'transportadora_id' THEN v_end->>'transportadora_id' END,
      'servico', CASE WHEN v_end ? 'servico' THEN v_end->>'servico' END)));
  v_custo := coalesce((v_calc->>'custo_frete')::numeric, 0);
  v_new := (v_calc->'endereco_entrega') - 'desconto';
  IF v_sem THEN
    v_new := v_new || jsonb_build_object('local', v_centro.rotulo);
    v_ft := 'FOB_CLIENTE';
  ELSE
    v_new := v_new || jsonb_build_object('frete', coalesce(v_new->'frete','{}'::jsonb) || jsonb_build_object(
      'cobrado', coalesce(v.valor_frete,0), 'custo', v_custo, 'gratis', coalesce(v.valor_frete,0) = 0,
      'motivo', 'Troca de entrega pelo comercial: ' || v_motivo, 'absorvido', true));
    v_ft := 'CIF_ABSORVIDO';
  END IF;
  FOREACH v_k IN ARRAY ARRAY['desconto','bonificacao','socio'] LOOP
    IF v.endereco_entrega ? v_k THEN v_new := v_new || jsonb_build_object(v_k, v.endereco_entrega->v_k); END IF;
  END LOOP;

  v_de := coalesce(public.fn_mesa_sp_modal_do_pedido(v.id), public.fn_mesa_sp_modal_sugerido(v.id)->>'modal');
  SELECT nome INTO v_de_nome FROM b2c_modal_entrega WHERE codigo = v_de;
  v_para_nome := v_mm.nome;
  IF lower(coalesce(v.endereco_entrega->>'modal','')) = v_modo
     AND (v_sem OR regexp_replace(coalesce(v.endereco_entrega->>'cep',''),'\D','','g') = regexp_replace(coalesce(v_end->>'cep',''),'\D','','g')
                   AND lower(btrim(coalesce(v.endereco_entrega->>'numero',''))) = lower(btrim(coalesce(v_end->>'numero','')))) THEN
    RAISE EXCEPTION 'O pedido já está com essa entrega.' USING ERRCODE = '22023'; END IF;

  IF p_simular THEN
    RETURN jsonb_build_object('ok', true, 'simulacao', true, 'modo', v_modo, 'modal', v_mm.modal_codigo, 'de', v_de,
      'custo', v_custo, 'prazo_dias', v_new->'frete'->'prazo_dias', 'servico', v_new->'frete'->>'servico',
      'cotacao_id', v_new->'frete'->>'cotacao_id', 'endereco_entrega', v_new, 'frete_tipo', v_ft,
      'valor_liquido', v.valor_liquido, 'valor_frete', v.valor_frete, 'avisos', v_calc->'avisos');
  END IF;

  UPDATE pedidos SET endereco_entrega = v_new, frete_tipo = v_ft, estimativa_frete_valor = v_custo,
         transportadora_id = CASE WHEN v_new ? 'transportadora_id' THEN (v_new->>'transportadora_id')::uuid ELSE transportadora_id END
   WHERE id = v.id;

  v_emb := EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v.id AND tipo_evento = 'mesa_embalado');
  IF v_emb AND v_de IS DISTINCT FROM v_mm.modal_codigo THEN
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
    VALUES (v.id, 'mesa_modal_trocado',
      format('Comercial: modal trocado de %s para %s — %s', coalesce(v_de,'(sem modal)'), v_mm.modal_codigo, v_motivo),
      jsonb_build_object('de', v_de, 'para', v_mm.modal_codigo, 'motivo', v_motivo, 'momento', 'comercial', 'auth_uid', v_uid),
      v_uid, false, 'humano', 'comercial');
  END IF;

  -- Pedido_eventos não aceita tipo 'entrega_alterada' (CHECK): registrado como 'alterado' com metadata.acao.
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
  VALUES (v.id, 'alterado',
    'Entrega alterada pelo comercial: ' || coalesce(v_de_nome, v_de, '(sem modal)') || ' → ' || v_para_nome || ' — ' || v_motivo,
    jsonb_build_object('acao', 'entrega_alterada', 'motivo', v_motivo,
      'antes', jsonb_build_object('entrega', v.endereco_entrega, 'frete_tipo', v.frete_tipo, 'estimativa_frete_valor', v.estimativa_frete_valor, 'modal', v_de),
      'depois', jsonb_build_object('entrega', v_new, 'frete_tipo', v_ft, 'estimativa_frete_valor', v_custo, 'modal', v_mm.modal_codigo)),
    v_uid, false, 'humano', 'comercial');

  v_linha := 'Entrega alterada pelo comercial: ' || coalesce(v_de_nome, v_de, '(sem modal)') || ' → ' || v_para_nome || ' — ' || v_motivo;
  UPDATE pedidos SET instrucao_expedicao = concat_ws(E'\n', nullif(btrim(coalesce(instrucao_expedicao,'')),''), v_linha),
         instrucao_expedicao_lida_em = NULL, instrucao_expedicao_lida_por = NULL
   WHERE id = v.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
  VALUES (v.id, 'instrucao_expedicao_definida', 'Instrução para expedição: ' || v_linha,
          jsonb_build_object('antes', v.instrucao_expedicao, 'acrescentado', v_linha), true, v_uid, 'humano', 'comercial');

  RETURN jsonb_build_object('ok', true, 'id_externo', v.id_externo, 'de', v_de, 'para', v_mm.modal_codigo, 'modo', v_modo,
    'custo', v_custo, 'prazo_dias', v_new->'frete'->'prazo_dias', 'frete_tipo', v_ft, 'valor_liquido', v.valor_liquido,
    'mesa_modal_trocado', v_emb AND v_de IS DISTINCT FROM v_mm.modal_codigo, 'instrucao', v_linha);
END $function$;
REVOKE ALL ON FUNCTION public.vd_trocar_entrega(uuid, text, jsonb, text, uuid, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.vd_trocar_entrega(uuid, text, jsonb, text, uuid, boolean) TO authenticated, service_role;