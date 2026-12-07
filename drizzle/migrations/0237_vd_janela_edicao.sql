SET LOCAL lock_timeout = '3s';

-- VD-EDITAR-ATE-SEPARACAO etapa 1 (07/12/2026, decisao Flavio): dimensao da janela de edicao da Venda Direta.
-- Nao usa pedido_edicao_campo (compartilhada com o B2B, sem escopo).
CREATE TABLE public.vd_edicao_campo (
  campo text NOT NULL,
  situacao_pagamento text NOT NULL CHECK (situacao_pagamento IN ('aguardando','pago','sem_cobranca')),
  permitido boolean NOT NULL DEFAULT false,
  regra_valor text,
  rotulo text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  PRIMARY KEY (campo, situacao_pagamento)
);
GRANT SELECT ON public.vd_edicao_campo TO authenticated;
GRANT ALL ON public.vd_edicao_campo TO service_role;
ALTER TABLE public.vd_edicao_campo ENABLE ROW LEVEL SECURITY;
CREATE POLICY vd_edicao_campo_leitura ON public.vd_edicao_campo FOR SELECT TO authenticated USING (true);

INSERT INTO public.vd_edicao_campo (campo, situacao_pagamento, permitido, regra_valor, rotulo) VALUES
 ('itens','aguardando',true,NULL,'Itens'),
 ('itens','pago',true,'total_igual','Itens'),
 ('itens','sem_cobranca',true,NULL,'Itens'),
 ('cliente','aguardando',true,NULL,'Cliente'),
 ('cliente','pago',true,NULL,'Cliente'),
 ('cliente','sem_cobranca',true,NULL,'Cliente'),
 ('entrega','aguardando',true,NULL,'Entrega'),
 ('entrega','pago',true,'total_igual','Entrega'),
 ('entrega','sem_cobranca',true,NULL,'Entrega'),
 ('cd','aguardando',true,'xpm_apos_pago','CD de expedição'),
 ('cd','pago',true,NULL,'CD de expedição'),
 ('cd','sem_cobranca',true,NULL,'CD de expedição'),
 ('meio_pagamento','aguardando',true,NULL,'Meio de pagamento'),
 ('meio_pagamento','pago',false,NULL,'Meio de pagamento'),
 ('meio_pagamento','sem_cobranca',false,NULL,'Meio de pagamento'),
 ('observacoes','aguardando',true,NULL,'Observações'),
 ('observacoes','pago',true,NULL,'Observações'),
 ('observacoes','sem_cobranca',true,NULL,'Observações');

-- Fonte unica da janela de edicao (SNCF e FOP). Janela = fatos, nao estagio.
CREATE OR REPLACE FUNCTION public.fn_vd_permissoes_edicao(p_pedido_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v record; v_regra text; v_sit text; v_bloq text; v_campos jsonb := '{}'::jsonb; r record; v_motivo text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_gestao', auth.uid())
                                     OR public.tem_permissao('tela.venda_direta_novo', auth.uid())) THEN
    RAISE EXCEPTION 'Sem permissao para pedidos do Site SP.' USING ERRCODE = '42501'; END IF;
  SELECT p.id, p.id_externo, p.origem, p.estagio, p.cancelado_em, p.nf_numero, p.xpm_enviado_em, p.xpm_expedicao_codigo, p.regra_pagamento_id
    INTO v FROM pedidos p WHERE p.id = p_pedido_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Pedido nao encontrado.' USING ERRCODE = 'P0002'; END IF;
  IF v.origem <> 'venda_direta' THEN RAISE EXCEPTION 'Janela de edicao so vale para Pedidos Site SP.' USING ERRCODE = '22023'; END IF;
  SELECT codigo INTO v_regra FROM regras_pagamento_pedido WHERE id = v.regra_pagamento_id;

  v_sit := CASE
    WHEN v_regra IN ('bonificacao','conta_corrente_socio') THEN 'sem_cobranca'
    WHEN EXISTS (SELECT 1 FROM provisao_recebimento WHERE pedido_id = v.id AND pago_em IS NOT NULL)
         OR v.estagio NOT IN ('aguardando_pagamento','cobranca') THEN 'pago'
    ELSE 'aguardando' END;

  v_bloq := CASE
    WHEN v.cancelado_em IS NOT NULL THEN 'Pedido cancelado.'
    WHEN EXISTS (SELECT 1 FROM vd_devolucao WHERE pedido_id = v.id AND status IN ('solicitada','aprovada','aguardando_devolucao','estorno_enviado','falhou'))
      THEN 'Reembolso/devolução em andamento.'
    WHEN v.nf_numero IS NOT NULL OR EXISTS (SELECT 1 FROM nfs_emitidas n WHERE n.pedido_venda_id = v.id AND n.tipo = 'saida'
                                             AND coalesce(n.situacao,'') NOT IN ('cancelada','denegada','rejeitada'))
      THEN 'NF de saída já emitida — alteração só por cancelamento ou devolução.'
    WHEN v.xpm_expedicao_codigo IS NOT NULL OR v.xpm_enviado_em IS NOT NULL THEN 'Pedido já foi para a XPM.'
    WHEN EXISTS (SELECT 1 FROM pedido_eventos WHERE pedido_id = v.id AND tipo_evento = 'mesa_separacao_iniciada')
      THEN 'Separação já iniciada na Mesa SP.'
    WHEN v.estagio NOT IN ('aguardando_pagamento','cobranca','pre_faturamento','pre_separacao')
      THEN 'Pedido em ' || v.estagio || ' — fora da janela de edição.'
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

  RETURN jsonb_build_object('pedido_id', v.id, 'id_externo', v.id_externo, 'janela_aberta', v_bloq IS NULL,
    'motivo_bloqueio', v_bloq, 'situacao_pagamento', v_sit, 'campos', v_campos);
END $function$;

-- Recusa com o motivo da janela (porta unica de escrita).
CREATE OR REPLACE FUNCTION public.fn_vd_exigir_campo_editavel(p_perm jsonb, p_campo text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF coalesce((p_perm->'campos'->p_campo->>'pode')::boolean, false) THEN RETURN; END IF;
  RAISE EXCEPTION 'Pedido %: %', p_perm->>'id_externo',
    coalesce(p_perm->'campos'->p_campo->>'motivo', p_perm->>'motivo_bloqueio', 'edição de "' || p_campo || '" não permitida.')
    USING ERRCODE = '22023';
END $function$;

-- Cancela o pedido no Bling (se ja desceu) e tira da fila; devolve a linha antiga da fila (ou null).
-- Mecanismo unico usado por vd_trocar_cd e vd_editar_pedido.
CREATE OR REPLACE FUNCTION public.fn_vd_cancelar_descida_bling(p_pedido_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_fila bling_pedido_fila_b2c%ROWTYPE; v_cancel uuid; v_ext text;
BEGIN
  SELECT * INTO v_fila FROM bling_pedido_fila_b2c WHERE pedido_id = p_pedido_id FOR UPDATE;
  IF v_fila.id IS NULL THEN RETURN NULL; END IF;
  SELECT id_externo INTO v_ext FROM pedidos WHERE id = p_pedido_id;
  IF v_fila.status = 'processando' THEN
    RAISE EXCEPTION 'Pedido % esta descendo ao Bling agora — tente em 1 minuto.', v_ext; END IF;
  IF v_fila.bling_pedido_id IS NOT NULL THEN
    v_cancel := public.fn_bling_situacao_enfileirar(p_pedido_id, 'Cancelado', p_motivo);
    IF v_cancel IS NULL THEN RAISE EXCEPTION 'Nao consegui enfileirar o cancelamento do pedido Bling % — nada foi alterado.', v_fila.bling_pedido_numero; END IF;
  END IF;
  DELETE FROM bling_pedido_fila_b2c WHERE id = v_fila.id;
  RETURN to_jsonb(v_fila);
END $function$;

REVOKE ALL ON FUNCTION public.fn_vd_permissoes_edicao(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_vd_permissoes_edicao(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_vd_cancelar_descida_bling(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_vd_cancelar_descida_bling(uuid, text) TO service_role;