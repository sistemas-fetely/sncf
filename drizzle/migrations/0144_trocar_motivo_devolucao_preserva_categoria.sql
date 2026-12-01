SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.trocar_motivo_devolucao(p_devolucao_id uuid, p_motivo_codigo text, p_justificativa text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- motivo_categoria guarda a categoria do parâmetro ('devolucao_motivo'); a culpa vem da view por parametros.pai_valor.
  UPDATE devolucao SET motivo_codigo = p_motivo_codigo,
         observacao = coalesce(observacao,'') || E'\n' || to_char(now() AT TIME ZONE 'America/Sao_Paulo','DD/MM/YYYY HH24:MI') || ' · ' || v_txt
   WHERE id = d.id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id)
  SELECT d.pedido_id, 'devolucao', d.numero || ' · ' || v_txt, jsonb_build_object('devolucao_id', d.id, 'acao', 'trocar_motivo'), false, auth.uid()
   WHERE d.pedido_id IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'devolucao', d.numero, 'motivo', p_motivo_codigo);
END $function$;