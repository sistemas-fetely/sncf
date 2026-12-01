SET LOCAL lock_timeout = '3s';

-- REENVIO-B2C (01/12/2026, decisão Flávio): troca de desfecho por admin + reenvio B2C pelo motor do Refaturar.
ALTER TABLE public.devolucao
  ADD COLUMN IF NOT EXISTS endereco_reenvio jsonb,
  ADD COLUMN IF NOT EXISTS reenvio_forcado_motivo text,
  ADD COLUMN IF NOT EXISTS reenvio_forcado_por uuid,
  ADD COLUMN IF NOT EXISTS reenvio_forcado_em timestamptz,
  ADD COLUMN IF NOT EXISTS reenvio_xpm_anterior text;
COMMENT ON COLUMN public.devolucao.endereco_reenvio IS 'Endereço de entrega do reenvio (logradouro, numero, complemento, bairro, cidade, uf, cep). Obrigatório para a NF de reenvio.';
COMMENT ON COLUMN public.devolucao.reenvio_xpm_anterior IS 'Código da expedição XPM substituída pelo reenvio (não pode ser adotada de novo).';

ALTER TABLE public.devolucao DROP CONSTRAINT devolucao_ancora_unica;
ALTER TABLE public.devolucao ADD CONSTRAINT devolucao_ancora_unica CHECK (pedido_id IS NOT NULL OR shopify_pedido_id IS NOT NULL);

ALTER TABLE public.nfs_emitidas DROP CONSTRAINT nfs_emitidas_vinculo_origem_check;
ALTER TABLE public.nfs_emitidas ADD CONSTRAINT nfs_emitidas_vinculo_origem_check CHECK ((vinculo_origem IS NULL) OR (vinculo_origem = ANY (ARRAY['wns','valor_cnpj','bling','manual','declarado','refaturar','reenvio'])));

CREATE TABLE public.devolucao_reenvio_etapa (
  codigo text PRIMARY KEY,
  rotulo text NOT NULL,
  descricao text,
  ordem int NOT NULL,
  tom text NOT NULL DEFAULT 'pendente' CHECK (tom IN ('pendente','erro','ok'))
);
GRANT SELECT ON public.devolucao_reenvio_etapa TO authenticated;
GRANT ALL ON public.devolucao_reenvio_etapa TO service_role;
ALTER TABLE public.devolucao_reenvio_etapa ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Leitura autenticada" ON public.devolucao_reenvio_etapa FOR SELECT TO authenticated USING (true);
INSERT INTO public.devolucao_reenvio_etapa (codigo, rotulo, descricao, ordem, tom) VALUES
 ('sem_endereco','Reenvio: falta endereço','Informe o endereço de reenvio na gaveta da devolução.',1,'pendente'),
 ('aguardando_conferencia','Reenvio: aguardando conferência','A NF de reenvio só sai depois do retorno físico conferido (ou forçada por admin).',2,'pendente'),
 ('pronto_gerar_nf','Reenvio: gerar NF','Tudo pronto: gere a NF de reenvio.',3,'pendente'),
 ('nf_gerando','Reenvio: gerando NF','NF de reenvio sendo criada no Bling.',4,'pendente'),
 ('nf_erro','Reenvio: erro na NF','A geração da NF de reenvio falhou; veja o erro e tente de novo.',5,'erro'),
 ('nf_rascunho','Reenvio: NF em rascunho','NF em rascunho no Bling: o Fiscal valida e transmite.',6,'pendente'),
 ('enviando_xpm','Reenvio: indo para a XPM','NF autorizada; pedido na fila de expedição da XPM.',7,'pendente'),
 ('xpm_erro','Reenvio: erro na XPM','O envio do reenvio à XPM falhou.',8,'erro'),
 ('concluido','Reenvio enviado','Reenvio enviado à XPM; devolução encerrada.',9,'ok');

CREATE OR REPLACE FUNCTION public.fn_eh_admin_devolucao(p_user uuid DEFAULT auth.uid())
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT p_user IS NOT NULL AND (public.has_role(p_user, 'super_admin') OR public.has_role(p_user, 'admin_ti')) $$;
GRANT EXECUTE ON FUNCTION public.fn_eh_admin_devolucao(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_devolucao_usa_motor_substituta(p_devolucao_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM devolucao d WHERE d.id = p_devolucao_id
                   AND (d.finalidade = 'refaturar' OR (d.finalidade = 'devolucao' AND d.desfecho = 'reenvio' AND d.canal = 'b2c')))
$$;

CREATE OR REPLACE FUNCTION public.fn_devolucao_achar_pedido(p_shopify_pedido_id text, p_nf_original_id uuid)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT coalesce(
    (SELECT p.id FROM shopify_pedidos sp JOIN pedidos p ON p.id_externo = 'SHP-' || regexp_replace(sp.order_name, '\D', '', 'g')
      WHERE sp.shopify_id = p_shopify_pedido_id AND p.cancelado_em IS NULL LIMIT 1),
    (SELECT f.pedido_id FROM xpm_pedido_fila_b2c f WHERE f.nf_id = p_nf_original_id AND f.pedido_id IS NOT NULL LIMIT 1),
    (SELECT n.pedido_venda_id FROM nfs_emitidas n WHERE n.id = p_nf_original_id))
$$;

CREATE OR REPLACE FUNCTION public.fn_trg_devolucao_reenvio_pedido()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.desfecho = 'reenvio' AND NEW.pedido_id IS NULL THEN
    NEW.pedido_id := public.fn_devolucao_achar_pedido(NEW.shopify_pedido_id, NEW.nf_original_id);
    IF NEW.pedido_id IS NULL THEN
      RAISE EXCEPTION 'Devolução %: pedido do SNCF não encontrado (Shopify, fila XPM ou NF original). Reenvio exige o pedido.', NEW.numero;
    END IF;
    NEW.observacao := coalesce(NEW.observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')
      || ' · pedido ' || (SELECT id_externo FROM pedidos WHERE id = NEW.pedido_id) || ' vinculado para o reenvio';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_devolucao_reenvio_pedido BEFORE INSERT OR UPDATE OF desfecho ON public.devolucao
  FOR EACH ROW WHEN (NEW.desfecho = 'reenvio') EXECUTE FUNCTION public.fn_trg_devolucao_reenvio_pedido();

CREATE OR REPLACE FUNCTION public.fn_devolucao_reembolso_executado(p_devolucao_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT EXISTS (SELECT 1 FROM vw_reembolso_loja r WHERE r.devolucao_id = p_devolucao_id AND r.estorno = 'pago')
      OR EXISTS (SELECT 1 FROM devolucao d WHERE d.id = p_devolucao_id AND d.ressarcimento_mov_id IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION public.trocar_desfecho_devolucao(p_devolucao_id uuid, p_desfecho_novo text, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; v_nome text; v_txt text; v_ped uuid;
BEGIN
  IF NOT public.fn_eh_admin_devolucao() THEN RAISE EXCEPTION 'Só administrador pode trocar o desfecho da devolução.'; END IF;
  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 5 THEN RAISE EXCEPTION 'Motivo obrigatório (mínimo 5 caracteres).'; END IF;
  IF p_desfecho_novo NOT IN ('reembolso','reenvio','haver','troca','sem_ressarcimento','nenhum') THEN
    RAISE EXCEPTION 'Desfecho inválido para troca: % (abater dívida exige o fluxo de decisão com a parcela).', p_desfecho_novo;
  END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução % já %: desfecho não pode mais ser trocado.', d.numero, d.status; END IF;
  IF d.desfecho = p_desfecho_novo THEN RAISE EXCEPTION 'Devolução % já tem desfecho %.', d.numero, d.desfecho; END IF;
  IF d.desfecho = 'abater_divida' THEN RAISE EXCEPTION 'Devolução %: abatimento de dívida já aplicado na parcela — desfaça o abatimento antes de trocar o desfecho.', d.numero; END IF;
  IF d.haver_id IS NOT NULL THEN RAISE EXCEPTION 'Devolução %: haver já gerado — não é possível trocar o desfecho.', d.numero; END IF;
  IF d.ressarcimento_mov_id IS NOT NULL THEN RAISE EXCEPTION 'Devolução %: ressarcimento já vinculado ao extrato — não é possível trocar o desfecho.', d.numero; END IF;
  IF public.fn_devolucao_reembolso_executado(d.id) THEN RAISE EXCEPTION 'Devolução %: reembolso já executado — não é possível trocar o desfecho.', d.numero; END IF;
  IF d.desfecho = 'reenvio' AND d.nf_sub_status IN ('gerando','rascunho','autorizada') THEN
    RAISE EXCEPTION 'Devolução %: NF de reenvio já % — descarte a NF antes de trocar o desfecho.', d.numero, d.nf_sub_status;
  END IF;
  IF p_desfecho_novo = 'reenvio' THEN
    IF d.canal <> 'b2c' THEN RAISE EXCEPTION 'Reenvio por esta troca só para devolução B2C.'; END IF;
    v_ped := public.fn_devolucao_achar_pedido(d.shopify_pedido_id, d.nf_original_id);
    IF coalesce(d.pedido_id, v_ped) IS NULL THEN RAISE EXCEPTION 'Devolução %: pedido do SNCF não encontrado. Reenvio exige o pedido.', d.numero; END IF;
  END IF;
  SELECT full_name INTO v_nome FROM profiles WHERE id = auth.uid();
  v_txt := format('desfecho alterado de %s para %s por %s · %s', d.desfecho, p_desfecho_novo, coalesce(v_nome, auth.uid()::text, 'sistema'), btrim(p_motivo));
  UPDATE devolucao SET desfecho = p_desfecho_novo,
         observacao = coalesce(observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') || ' · ' || v_txt
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id)
  SELECT coalesce(d.pedido_id, v_ped), 'devolucao', d.numero || ' · ' || v_txt,
         jsonb_build_object('devolucao_id', d.id, 'acao', 'trocar_desfecho', 'de', d.desfecho, 'para', p_desfecho_novo), false, auth.uid()
   WHERE coalesce(d.pedido_id, v_ped) IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'devolucao', d.numero, 'de', d.desfecho, 'para', p_desfecho_novo);
END $$;
GRANT EXECUTE ON FUNCTION public.trocar_desfecho_devolucao(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.trocar_motivo_devolucao(p_devolucao_id uuid, p_motivo_codigo text, p_justificativa text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; v_label text; v_nome text; v_txt text;
BEGIN
  IF NOT public.fn_eh_admin_devolucao() THEN RAISE EXCEPTION 'Só administrador pode trocar o motivo da devolução.'; END IF;
  IF p_justificativa IS NULL OR length(btrim(p_justificativa)) < 5 THEN RAISE EXCEPTION 'Justificativa obrigatória (mínimo 5 caracteres).'; END IF;
  SELECT label INTO v_label FROM parametros WHERE categoria = 'devolucao_motivo' AND valor = p_motivo_codigo AND coalesce(ativo, true);
  IF v_label IS NULL THEN RAISE EXCEPTION 'Motivo % não cadastrado em parâmetros (devolucao_motivo).', p_motivo_codigo; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.status = 'cancelada' THEN RAISE EXCEPTION 'Devolução % cancelada.', d.numero; END IF;
  IF d.motivo_codigo IS NOT DISTINCT FROM p_motivo_codigo THEN RAISE EXCEPTION 'Devolução % já está com o motivo %.', d.numero, v_label; END IF;
  SELECT full_name INTO v_nome FROM profiles WHERE id = auth.uid();
  v_txt := format('motivo alterado de %s para %s por %s · %s', coalesce(d.motivo_codigo,'(sem motivo)'), p_motivo_codigo, coalesce(v_nome, auth.uid()::text), btrim(p_justificativa));
  UPDATE devolucao SET motivo_codigo = p_motivo_codigo,
         motivo_categoria = coalesce((SELECT pai_valor FROM parametros WHERE categoria = 'devolucao_motivo' AND valor = p_motivo_codigo), motivo_categoria),
         observacao = coalesce(observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') || ' · ' || v_txt
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id)
  SELECT d.pedido_id, 'devolucao', d.numero || ' · ' || v_txt, jsonb_build_object('devolucao_id', d.id, 'acao', 'trocar_motivo'), false, auth.uid()
   WHERE d.pedido_id IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'devolucao', d.numero, 'motivo', p_motivo_codigo);
END $$;
GRANT EXECUTE ON FUNCTION public.trocar_motivo_devolucao(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_salvar_endereco(p_devolucao_id uuid, p_endereco jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; v_end jsonb; v_antigo jsonb; v_cep text; v_ped uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT usuario_tem_acao('acao.pedido_devolver') THEN RAISE EXCEPTION 'Sem permissao (acao.pedido_devolver).'; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'Devolução não encontrada.'; END IF;
  IF d.desfecho <> 'reenvio' OR d.finalidade <> 'devolucao' THEN RAISE EXCEPTION 'Devolução % não tem desfecho reenvio.', d.numero; END IF;
  IF d.status IN ('encerrada','cancelada') THEN RAISE EXCEPTION 'Devolução % já %.', d.numero, d.status; END IF;
  IF d.nf_sub_status IN ('gerando','rascunho','autorizada') THEN
    RAISE EXCEPTION 'NF de reenvio já % — o endereço não pode mais mudar (descarte a NF antes).', d.nf_sub_status;
  END IF;
  v_cep := regexp_replace(coalesce(p_endereco->>'cep',''), '\D', '', 'g');
  v_end := jsonb_build_object('logradouro', nullif(btrim(p_endereco->>'logradouro'),''), 'numero', nullif(btrim(p_endereco->>'numero'),''),
            'complemento', coalesce(btrim(p_endereco->>'complemento'),''), 'bairro', nullif(btrim(p_endereco->>'bairro'),''),
            'cidade', nullif(btrim(p_endereco->>'cidade'),''), 'uf', upper(nullif(btrim(p_endereco->>'uf'),'')), 'cep', v_cep);
  IF v_end->>'logradouro' IS NULL OR v_end->>'numero' IS NULL OR v_end->>'bairro' IS NULL OR v_end->>'cidade' IS NULL THEN
    RAISE EXCEPTION 'Endereço incompleto: logradouro, número, bairro e cidade são obrigatórios.'; END IF;
  IF length(v_cep) <> 8 THEN RAISE EXCEPTION 'CEP inválido (8 dígitos): %', p_endereco->>'cep'; END IF;
  IF coalesce(v_end->>'uf','') !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'UF inválida: %', p_endereco->>'uf'; END IF;
  v_ped := d.pedido_id;
  IF v_ped IS NULL THEN RAISE EXCEPTION 'Devolução % sem pedido vinculado.', d.numero; END IF;
  SELECT endereco_entrega INTO v_antigo FROM pedidos WHERE id = v_ped FOR UPDATE;
  UPDATE devolucao SET endereco_reenvio = v_end WHERE id = d.id;
  UPDATE pedidos SET endereco_entrega = (coalesce(v_antigo,'{}'::jsonb) - 'postal_confianca') || v_end WHERE id = v_ped;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id)
  VALUES (v_ped, 'alterado', d.numero || ' · endereço de entrega trocado para o reenvio',
          jsonb_build_object('devolucao_id', d.id, 'acao', 'reenvio_endereco', 'endereco_anterior', v_antigo, 'endereco_novo', v_end), false, auth.uid());
  RETURN jsonb_build_object('ok', true, 'endereco', v_end);
END $$;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_salvar_endereco(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_forcar(p_devolucao_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record;
BEGIN
  IF NOT public.fn_eh_admin_devolucao() THEN RAISE EXCEPTION 'Só administrador pode forçar a NF de reenvio.'; END IF;
  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 10 THEN RAISE EXCEPTION 'Motivo obrigatório (mínimo 10 caracteres).'; END IF;
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  IF d.id IS NULL OR d.desfecho <> 'reenvio' THEN RAISE EXCEPTION 'Devolução sem desfecho reenvio.'; END IF;
  UPDATE devolucao SET reenvio_forcado_motivo = btrim(p_motivo), reenvio_forcado_por = auth.uid(), reenvio_forcado_em = now(),
         observacao = coalesce(observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') || ' · NF de reenvio liberada sem conferência completa · ' || btrim(p_motivo)
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id)
  SELECT d.pedido_id, 'devolucao', d.numero || ' · NF de reenvio forçada sem conferência completa · ' || btrim(p_motivo),
         jsonb_build_object('devolucao_id', d.id, 'acao', 'reenvio_forcar'), false, auth.uid() WHERE d.pedido_id IS NOT NULL;
  RETURN jsonb_build_object('ok', true);
END $$;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_forcar(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_exigir_pronta(p_devolucao_id uuid)
 RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; v record;
BEGIN
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id;
  IF d.id IS NULL OR d.finalidade <> 'devolucao' OR d.desfecho <> 'reenvio' THEN RAISE EXCEPTION 'Devolução sem desfecho reenvio.'; END IF;
  IF d.canal <> 'b2c' THEN RAISE EXCEPTION 'NF de reenvio só para devolução B2C.'; END IF;
  IF d.pedido_id IS NULL THEN RAISE EXCEPTION 'Devolução % sem pedido vinculado.', d.numero; END IF;
  IF d.nf_dev_status IS DISTINCT FROM 'autorizada' THEN RAISE EXCEPTION 'NF de devolução de % ainda não autorizada.', d.numero; END IF;
  IF d.endereco_reenvio IS NULL THEN RAISE EXCEPTION 'Informe o endereço de reenvio antes de gerar a NF.'; END IF;
  SELECT qtd_declarada, qtd_retornada INTO v FROM vw_devolucao WHERE id = d.id;
  IF d.reenvio_forcado_em IS NULL AND (coalesce(v.qtd_declarada,0) = 0 OR coalesce(v.qtd_retornada,0) <> v.qtd_declarada) THEN
    RAISE EXCEPTION 'Retorno físico não conferido (% de % unidades). Confira a devolução ou peça a um admin para forçar.', coalesce(v.qtd_retornada,0), coalesce(v.qtd_declarada,0);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_substituir(p_devolucao_id uuid, p_nf_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; o record; n record; p record; v_sub jsonb; v_com int; v_fila uuid;
BEGIN
  SELECT * INTO d FROM devolucao WHERE id = p_devolucao_id FOR UPDATE;
  SELECT * INTO o FROM nfs_emitidas WHERE id = d.nf_original_id;
  SELECT * INTO n FROM nfs_emitidas WHERE id = p_nf_id;
  SELECT id, id_externo, estagio, xpm_expedicao_codigo INTO p FROM pedidos WHERE id = d.pedido_id FOR UPDATE;
  -- Sem fn_nf_estornar_estoque: a mercadoria já entrou pela conferência da devolução.
  v_sub := public.confirmar_substituicao_nf(o.id, n.id, 'sync', 'Reenvio ' || d.numero || ': ' || d.motivo_texto, d.criado_por);
  UPDATE comissao_apuracao SET nf_id = n.id WHERE nf_id = o.id AND NOT EXISTS (SELECT 1 FROM comissao_apuracao x WHERE x.nf_id = n.id);
  GET DIAGNOSTICS v_com = ROW_COUNT;
  -- Volta para a esteira da XPM como pedido B2C novo: código novo vem de fn_xpm_proximo_codigo_expedicao.
  UPDATE pedidos SET nf_numero = n.numero, nf_data = n.data_emissao, estagio = 'faturado',
         xpm_expedicao_codigo = NULL, xpm_enviado_em = NULL, xpm_envio_erro = NULL
   WHERE id = p.id;
  INSERT INTO xpm_pedido_fila_b2c (nf_id, shopify_id, pedido_id, status)
  VALUES (n.id, coalesce(n.numero_pedido_loja, d.shopify_pedido_id), p.id, 'pendente')
  ON CONFLICT (nf_id) DO NOTHING RETURNING id INTO v_fila;
  UPDATE devolucao SET nf_substituta_id = n.id, nf_sub_status = 'autorizada', reenvio_status = 'enviando', reenvio_erro = NULL, reenvio_em = now(),
         reenvio_xpm_anterior = coalesce(p.xpm_expedicao_codigo, reenvio_xpm_anterior)
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, estagio_anterior, estagio_novo, descricao, metadata, automatico)
  VALUES (p.id, 'devolucao', p.estagio, 'faturado',
          format('%s · NF de reenvio %s substituiu a NF %s (sem estorno de estoque: a mercadoria voltou pela devolução). Títulos repontados (%s). Pedido de volta à fila da XPM; expedição anterior %s substituída.',
                 d.numero, n.numero, o.numero, coalesce(v_sub->>'titulos_repontados','0'), coalesce(p.xpm_expedicao_codigo,'—')),
          jsonb_build_object('devolucao_id', d.id, 'finalidade', 'reenvio', 'nf_original', o.numero, 'nf_reenvio', n.numero,
                             'substituicao', v_sub, 'comissao_repontada', v_com, 'expedicao_anterior', p.xpm_expedicao_codigo, 'fila_b2c_id', v_fila), true);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.fn_devolucao_reenvio_xpm_registrar(p_nf_id uuid, p_ok boolean, p_erro text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE d record; v_cod text;
BEGIN
  SELECT * INTO d FROM devolucao WHERE nf_substituta_id = p_nf_id AND finalidade = 'devolucao' AND desfecho = 'reenvio' AND status <> 'cancelada' FOR UPDATE;
  IF d.id IS NULL THEN RETURN jsonb_build_object('ok', true, 'reenvio', false); END IF;
  IF d.reenvio_status = 'concluido' THEN RETURN jsonb_build_object('ok', true, 'ja_concluido', true); END IF;
  IF NOT p_ok THEN
    UPDATE devolucao SET reenvio_status = 'erro', reenvio_erro = left(coalesce(p_erro,'erro sem mensagem'), 1000), reenvio_em = now() WHERE id = d.id;
    RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'erro');
  END IF;
  SELECT xpm_expedicao_codigo INTO v_cod FROM pedidos WHERE id = d.pedido_id;
  IF v_cod IS NULL THEN RAISE EXCEPTION 'Reenvio %: XPM confirmou mas o pedido ficou sem código de expedição.', d.numero; END IF;
  -- NF entra na mesma esteira de NF represada da XPM (aguardando_xpm até o Conferido).
  INSERT INTO xpm_nf_fila (nf_id, pedido_id, expedicao_codigo, status)
  VALUES (p_nf_id, d.pedido_id, v_cod, 'aguardando_xpm') ON CONFLICT (nf_id) DO NOTHING;
  UPDATE devolucao SET reenvio_status = 'concluido', reenvio_erro = NULL, reenvio_em = now(),
         status = 'encerrada', encerrado_em = now(), encerrado_por = coalesce(encerrado_por, d.criado_por)
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
  VALUES (d.pedido_id, 'devolucao', format('%s · reenvio enviado à XPM como %s (expedição anterior %s). Devolução encerrada.', d.numero, v_cod, coalesce(d.reenvio_xpm_anterior,'—')),
          jsonb_build_object('devolucao_id', d.id, 'finalidade', 'reenvio', 'expedicao_codigo', v_cod), true);
  RETURN jsonb_build_object('ok', true, 'reenvio', true, 'status', 'concluido', 'expedicao_codigo', v_cod);
END $$;
REVOKE EXECUTE ON FUNCTION public.fn_devolucao_reenvio_xpm_registrar(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_devolucao_reenvio_xpm_registrar(uuid, boolean, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.fn_devolucao_reenvio_substituir(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE VIEW public.vw_devolucao_reenvio WITH (security_invoker = true) AS
SELECT d.id, d.numero, d.pedido_id, d.endereco_reenvio, d.nf_sub_status, d.nf_sub_numero, d.nf_sub_erro,
       d.reenvio_status, d.reenvio_erro, d.reenvio_em, d.reenvio_forcado_em, d.reenvio_forcado_motivo, d.reenvio_xpm_anterior, d.nf_dev_status,
       v.qtd_declarada, v.qtd_retornada,
       p.id_externo AS pedido_ref, p.xpm_expedicao_codigo,
       e.codigo AS etapa, e.rotulo AS etapa_rotulo, e.descricao AS etapa_descricao, e.tom AS etapa_tom
  FROM devolucao d
  LEFT JOIN vw_devolucao v ON v.id = d.id
  LEFT JOIN pedidos p ON p.id = d.pedido_id
  LEFT JOIN LATERAL (SELECT CASE
      WHEN d.reenvio_status = 'concluido' THEN 'concluido'
      WHEN d.nf_substituta_id IS NOT NULL AND d.reenvio_status = 'erro' THEN 'xpm_erro'
      WHEN d.nf_substituta_id IS NOT NULL THEN 'enviando_xpm'
      WHEN d.endereco_reenvio IS NULL THEN 'sem_endereco'
      WHEN d.nf_sub_status = 'rascunho' THEN 'nf_rascunho'
      WHEN d.nf_sub_status = 'gerando' THEN 'nf_gerando'
      WHEN d.nf_sub_status = 'erro' THEN 'nf_erro'
      WHEN d.reenvio_forcado_em IS NULL AND (coalesce(v.qtd_declarada,0) = 0 OR coalesce(v.qtd_retornada,0) <> v.qtd_declarada) THEN 'aguardando_conferencia'
      ELSE 'pronto_gerar_nf' END AS cod) c ON true
  LEFT JOIN devolucao_reenvio_etapa e ON e.codigo = c.cod
 WHERE d.finalidade = 'devolucao' AND d.desfecho = 'reenvio' AND d.status <> 'cancelada';
GRANT SELECT ON public.vw_devolucao_reenvio TO authenticated;
GRANT SELECT ON public.vw_devolucao_reenvio TO service_role;

CREATE OR REPLACE FUNCTION public.fn_xpm_expedicao_viva(p_id_externo text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- PONTE-ESTA-NO-ESPELHO: expedicao que ainda vale para este pedido.
  -- Declarada cancelada nao conta — se contasse, o reenvio ficaria travado para sempre.
  -- REENVIO-B2C (01/12/2026): expedicao substituida por reenvio de devolucao tambem nao conta.
  select string_agg(x.codigo || ' (z' || x.expedicao_id_zenlog || ')', ', ' order by x.expedicao_id_zenlog)
    from xpm_expedicao x
   where x.cancelada_declarada_em is null
     and (x.codigo = p_id_externo
          or regexp_replace(substring(x.obs_expedicao, 'PED-[0-9/]+'), '(/[0-9]+)+$', '') = p_id_externo)
     and not exists (select 1 from devolucao dv join pedidos p on p.id = dv.pedido_id
                      where p.id_externo = p_id_externo and dv.reenvio_xpm_anterior = x.codigo);
$function$;

-- Patches textuais sobre as definições vivas: cada trecho antigo precisa existir exatamente uma vez (fail-loud).
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_fn regprocedure, p_de text[], p_para text[])
RETURNS void LANGUAGE plpgsql AS $p$
DECLARE s text; i int;
BEGIN
  s := pg_get_functiondef(p_fn);
  FOR i IN 1..array_length(p_de,1) LOOP
    IF (length(s) - length(replace(s, p_de[i], ''))) / length(p_de[i]) <> 1 THEN
      RAISE EXCEPTION 'Patch % trecho % não encontrado exatamente uma vez.', p_fn, i;
    END IF;
    s := replace(s, p_de[i], p_para[i]);
  END LOOP;
  EXECUTE s;
END $p$;
SELECT pg_temp.patch_fn('public.fn_refaturar_dados_nf_substituta(uuid)'::regprocedure,
 ARRAY[$q$IF d.id IS NULL OR d.finalidade IS DISTINCT FROM 'refaturar' THEN RAISE EXCEPTION 'Correção fiscal (refaturar) não encontrada.'; END IF;$q$, $q$v_cdn record; v_soma numeric;$q$, $q$  RETURN jsonb_build_object(
    'devolucao_numero'$q$, $q$    'valor_nf_original', v_nf.valor_nota);
END$q$],
 ARRAY[$q$IF d.id IS NULL OR NOT public.fn_devolucao_usa_motor_substituta(d.id) THEN RAISE EXCEPTION 'Correção fiscal (refaturar) ou reenvio de devolução não encontrado.'; END IF;$q$, $q$v_cdn record; v_ret jsonb; v_end jsonb; v_soma numeric;$q$, $q$  v_ret := jsonb_build_object(
    'devolucao_numero'$q$, $q$    'valor_nf_original', v_nf.valor_nota);
  -- REENVIO-B2C (01/12/2026): reenvio da devolução usa o endereço novo no destinatário e na etiqueta,
  -- nunca o da NF original nem o do contato Bling antigo (sem id de contato).
  IF d.finalidade = 'devolucao' AND d.desfecho = 'reenvio' THEN
    v_end := d.endereco_reenvio;
    IF v_end IS NULL THEN RAISE EXCEPTION 'Reenvio % sem endereço de reenvio. Nada gerado.', d.numero; END IF;
    v_ret := v_ret
      || jsonb_build_object('destinatario', jsonb_build_object('nome', v_cli.nome, 'numeroDocumento', v_cli.doc, 'tipoPessoa', v_cli.tp,
           'endereco', jsonb_strip_nulls(jsonb_build_object('endereco', v_end->>'logradouro', 'numero', v_end->>'numero', 'complemento', nullif(v_end->>'complemento',''),
             'bairro', v_end->>'bairro', 'cep', v_end->>'cep', 'municipio', v_end->>'cidade', 'uf', v_end->>'uf'))))
      || jsonb_build_object('transporte', (v_tr - 'etiqueta') || jsonb_build_object('etiqueta', jsonb_strip_nulls(jsonb_build_object(
           'nome', v_cli.nome, 'endereco', v_end->>'logradouro', 'numero', v_end->>'numero', 'complemento', nullif(v_end->>'complemento',''),
           'bairro', v_end->>'bairro', 'municipio', v_end->>'cidade', 'uf', v_end->>'uf', 'cep', v_end->>'cep'))))
      || jsonb_build_object('observacoes', format('NF emitida para reenvio da mercadoria devolvida pela NF %s (%s) · pedido %s', coalesce(d.nf_dev_numero,'?'), d.numero, v_ped.id_externo),
                            'finalidade', 'reenvio');
  END IF;
  RETURN v_ret;
END$q$]);
SELECT pg_temp.patch_fn('public.fn_refaturar_nf_sub_registrar(uuid,text,bigint,text,text)'::regprocedure,
 ARRAY[$q$IF d.id IS NULL OR d.finalidade IS DISTINCT FROM 'refaturar' THEN RAISE EXCEPTION 'Correção fiscal (refaturar) não encontrada.'; END IF;$q$, $q$    IF EXISTS (SELECT 1 FROM public.fn_refaturar_substituta_candidata(d.id)) THEN$q$, $q$jsonb_build_object('devolucao_id', d.id, 'finalidade', 'refaturar', 'nf_sub_bling_id'$q$, $q$reenvio_status = CASE WHEN p_status = 'erro' THEN 'erro' WHEN p_status = 'rascunho' THEN 'enviado' ELSE reenvio_status END$q$],
 ARRAY[$q$IF d.id IS NULL OR NOT public.fn_devolucao_usa_motor_substituta(d.id) THEN RAISE EXCEPTION 'Correção fiscal (refaturar) ou reenvio de devolução não encontrado.'; END IF;$q$, $q$    -- REENVIO-B2C: portões próprios (endereço, NF de devolução autorizada, retorno conferido ou forçado por admin).
    IF d.finalidade = 'devolucao' THEN PERFORM public.fn_devolucao_reenvio_exigir_pronta(d.id); END IF;
    IF EXISTS (SELECT 1 FROM public.fn_refaturar_substituta_candidata(d.id)) THEN$q$, $q$jsonb_build_object('devolucao_id', d.id, 'finalidade', CASE WHEN d.finalidade = 'devolucao' THEN 'reenvio' ELSE 'refaturar' END, 'nf_sub_bling_id'$q$, $q$reenvio_status = CASE WHEN p_status = 'erro' THEN 'erro' WHEN p_status = 'rascunho' AND d.finalidade = 'refaturar' THEN 'enviado' WHEN p_status = 'rascunho' THEN NULL ELSE reenvio_status END$q$]);
SELECT pg_temp.patch_fn('public.fn_trg_nf_refaturar_sub_vincula()'::regprocedure,
 ARRAY[$q$SELECT dv.id, dv.pedido_id, p.id_externo INTO d$q$, $q$   WHERE dv.finalidade = 'refaturar' AND dv.nf_sub_bling_id$q$, $q$NEW.vinculo_origem := 'refaturar';$q$],
 ARRAY[$q$SELECT dv.id, dv.pedido_id, p.id_externo, dv.finalidade INTO d$q$, $q$   WHERE (dv.finalidade = 'refaturar' OR (dv.finalidade = 'devolucao' AND dv.desfecho = 'reenvio')) AND dv.nf_sub_bling_id$q$, $q$NEW.vinculo_origem := CASE WHEN d.finalidade = 'devolucao' THEN 'reenvio' ELSE 'refaturar' END;$q$]);
SELECT pg_temp.patch_fn('public.fn_trg_nf_refaturar_substitui()'::regprocedure,
 ARRAY[$q$   WHERE dv.pedido_id = NEW.pedido_venda_id AND dv.finalidade = 'refaturar' AND dv.status <> 'cancelada'
     AND dv.nf_substituta_id IS NULL$q$, $q$  BEGIN
    v_est := public.fn_nf_estornar_estoque$q$],
 ARRAY[$q$   WHERE dv.pedido_id = NEW.pedido_venda_id AND dv.status <> 'cancelada'
     AND (dv.finalidade = 'refaturar'
          OR (dv.finalidade = 'devolucao' AND dv.desfecho = 'reenvio' AND dv.nf_sub_bling_id IS NOT NULL
              AND coalesce(NEW.bling_id,'') ~ '^\d+$' AND dv.nf_sub_bling_id = NEW.bling_id::bigint))
     AND dv.nf_substituta_id IS NULL$q$, $q$  -- REENVIO-B2C (01/12/2026): a mercadoria voltou fisicamente e já entrou pela conferência da devolução →
  -- NÃO estorna o estoque da NF original (duplicaria); a NF de reenvio baixa normalmente. Refaturar clássico intacto.
  IF d.finalidade = 'devolucao' THEN
    BEGIN
      PERFORM public.fn_devolucao_reenvio_substituir(d.id, NEW.id);
    EXCEPTION WHEN OTHERS THEN
      UPDATE devolucao SET reenvio_status = 'erro', reenvio_em = now(), reenvio_erro = 'NF de reenvio ' || coalesce(NEW.numero,'?') || ' chegou mas a substituição falhou: ' || SQLERRM
       WHERE id = d.id;
      INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)
      VALUES (NEW.pedido_venda_id, 'erro_automacao',
              format('%s · NF de reenvio %s chegou mas a substituição da NF %s falhou: %s', d.numero, coalesce(NEW.numero,'?'), o.numero, SQLERRM),
              jsonb_build_object('erro_origem', 'fn_devolucao_reenvio_substituir', 'devolucao_id', d.id, 'nf_id', NEW.id), true);
    END;
    RETURN NULL;
  END IF;

  BEGIN
    v_est := public.fn_nf_estornar_estoque$q$]);
SELECT pg_temp.patch_fn('public.fn_xpm_expedicao_orfa(uuid)'::regprocedure,
 ARRAY[$q$     and not exists (select 1 from declaracao_realidade d$q$],
 ARRAY[$q$     -- REENVIO-B2C: expedição substituída por reenvio de devolução nunca é adotada de novo.
     and not exists (select 1 from devolucao dv where dv.pedido_id = p.id and dv.reenvio_xpm_anterior = l.expedicao_codigo_retornado)
     and not exists (select 1 from declaracao_realidade d$q$]);