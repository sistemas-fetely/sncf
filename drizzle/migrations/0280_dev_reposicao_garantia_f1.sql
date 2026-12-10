SET LOCAL lock_timeout = '3s';

-- A. Finalidade do clone
ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS finalidade_clone text;
ALTER TABLE public.pedidos ADD CONSTRAINT pedidos_finalidade_clone_check
  CHECK (finalidade_clone IN ('reposicao_garantia','bonificacao','nova_venda')) NOT VALID;
COMMENT ON COLUMN public.pedidos.finalidade_clone IS 'Para que o clone foi criado (só em clone): reposicao_garantia abre garantia_caso.';

-- B. Caso da esteira de reposição em garantia
CREATE TABLE public.garantia_caso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_origem_id uuid NOT NULL REFERENCES public.pedidos(id),
  pedido_reposicao_id uuid NOT NULL REFERENCES public.pedidos(id),
  canal text NOT NULL CHECK (canal IN ('b2c','site_sp')),
  motivo_codigo text,
  variacao text NOT NULL CHECK (variacao IN ('nao_recebeu','avariado_errado')),
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','duplicado','indenizacao','encerrado')),
  status_em timestamptz NOT NULL DEFAULT now(),
  origem_entregue_na_abertura boolean NOT NULL DEFAULT false,
  reposicao_entregue_em timestamptz,
  contestacao_protocolo text,
  contestacao_resposta text CHECK (contestacao_resposta IN ('extravio','entrega_confirmada')),
  contestacao_respondida_em timestamptz,
  cliente_recebeu_dois_em timestamptz,
  recolhimento_modo text CHECK (recolhimento_modo IN ('retirada','postagem_reversa')),
  indenizacao_resultado text CHECK (indenizacao_resultado IN ('recebida','negada')),
  indenizacao_valor numeric,
  desfecho text CHECK (desfecho IN ('duplicado_recolhido','original_retornou','extravio_indenizado','extravio_negado')),
  devolucao_id uuid REFERENCES public.devolucao(id),
  criado_por uuid DEFAULT auth.uid(),
  criado_em timestamptz NOT NULL DEFAULT now(),
  encerrado_em timestamptz,
  CHECK (pedido_origem_id <> pedido_reposicao_id)
);
CREATE UNIQUE INDEX garantia_caso_reposicao_uq ON public.garantia_caso (pedido_reposicao_id);
CREATE INDEX garantia_caso_origem_idx ON public.garantia_caso (pedido_origem_id);
CREATE INDEX garantia_caso_devolucao_idx ON public.garantia_caso (devolucao_id) WHERE devolucao_id IS NOT NULL;
CREATE INDEX garantia_caso_abertos_idx ON public.garantia_caso (status) WHERE status <> 'encerrado';
ALTER TABLE public.garantia_caso ENABLE ROW LEVEL SECURITY;
CREATE POLICY garantia_caso_leitura ON public.garantia_caso FOR SELECT TO authenticated USING ((SELECT public.pode_ler_tabela('devolucao'::text)));
CREATE POLICY garantia_caso_escrita ON public.garantia_caso FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)));
GRANT SELECT ON public.garantia_caso TO authenticated;
GRANT ALL ON public.garantia_caso TO service_role;
COMMENT ON TABLE public.garantia_caso IS 'Esteira F-POP-006 trecho reposicao_garantia: pedido de origem x reposição bonificada. Tarefas pelo motor (caso_tipo garantia).';

ALTER TABLE public.devolucao ADD COLUMN IF NOT EXISTS garantia_caso_id uuid REFERENCES public.garantia_caso(id);
COMMENT ON COLUMN public.devolucao.garantia_caso_id IS 'Devolução aberta pela esteira de garantia: nunca reembolsa (GAR-REG-SEM-REEMBOLSO).';

-- Fato do caso: pedido_eventos dos dois pedidos + andamento do caso
CREATE OR REPLACE FUNCTION public.fn_garantia_fato(p_caso uuid, p_fato text, p_texto text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso; v_uid uuid := auth.uid(); v_autor uuid; v_nome text; v_ref text;
BEGIN
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso;
  SELECT o.id_externo||' → '||r.id_externo INTO v_ref FROM pedidos o, pedidos r WHERE o.id=g.pedido_origem_id AND r.id=g.pedido_reposicao_id;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico, operador_id, ator_tipo, ator_origem)
  SELECT x, 'anotacao', 'Garantia '||v_ref||': '||p_texto,
         jsonb_build_object('fato', p_fato, 'garantia_caso_id', p_caso, 'papel', CASE WHEN x=g.pedido_origem_id THEN 'origem' ELSE 'reposicao' END),
         v_uid IS NULL, v_uid, CASE WHEN v_uid IS NULL THEN 'sistema' ELSE 'humano' END, 'garantia'
  FROM unnest(ARRAY[g.pedido_origem_id, g.pedido_reposicao_id]) x;
  v_autor := coalesce(v_uid, g.criado_por);
  IF v_autor IS NOT NULL THEN
    SELECT full_name INTO v_nome FROM profiles WHERE user_id = v_autor LIMIT 1;
    INSERT INTO processo_caso_andamento (processo_id, caso_tipo, caso_id, caso_ref, pedido_id, devolucao_id, passo_nome, autor_user_id, autor_nome, texto)
    VALUES ((SELECT id FROM processos WHERE codigo='F-POP-006'), 'garantia', p_caso, v_ref, g.pedido_origem_id, g.devolucao_id, p_fato, v_autor,
            CASE WHEN v_uid IS NULL THEN 'Sistema' ELSE coalesce(v_nome,'Usuário') END, p_texto);
  END IF;
END $$;

-- Abre a devolução do pedido de origem pela porta única do canal, sem reembolso
CREATE OR REPLACE FUNCTION public.fn_garantia_abrir_devolucao(p_caso uuid, p_trecho text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso; o record; v_sid text; v_r jsonb; v_dev uuid; v_motivo text;
BEGIN
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso;
  SELECT id, id_externo INTO o FROM pedidos WHERE id = g.pedido_origem_id;
  v_motivo := CASE p_trecho WHEN 'entrega_falhou' THEN 'Garantia: pedido original voltou ao remetente (já reposto)' ELSE 'Garantia: duplicado recolhido do cliente (já reposto)' END;
  IF g.canal = 'b2c' THEN
    SELECT shopify_id INTO v_sid FROM shopify_pedidos WHERE order_name = '#'||regexp_replace(o.id_externo,'^SHP-','');
    IF v_sid IS NULL THEN RAISE EXCEPTION 'Pedido % não está no espelho da Shopify: não dá para abrir a devolução da garantia.', o.id_externo; END IF;
    v_r := registrar_devolucao_b2c(v_sid, v_motivo, NULL, 'nenhum');
  ELSE
    v_r := registrar_devolucao_pedido(o.id, NULL, v_motivo, false, NULL);
  END IF;
  v_dev := (v_r->>'devolucao_id')::uuid;
  UPDATE devolucao SET garantia_caso_id = p_caso,
    nao_entregue = CASE WHEN p_trecho='entrega_falhou' THEN true ELSE nao_entregue END,
    nao_entregue_em = CASE WHEN p_trecho='entrega_falhou' THEN now() ELSE nao_entregue_em END,
    observacao = concat_ws(' · ', observacao, 'Aberta pela garantia (sem reembolso, regra GAR-REG-SEM-REEMBOLSO; frete do retorno por conta da Fetely)'
      || CASE WHEN g.recolhimento_modo IS NOT NULL THEN '; recolhimento: '||replace(g.recolhimento_modo,'_',' ') ELSE '' END)
  WHERE id = v_dev;
  RETURN v_dev;
END $$;

-- Avança o caso pelos fatos (o banco decide; tarefa é guia)
CREATE OR REPLACE FUNCTION public.fn_garantia_caso_avancar(p_caso uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso; v_ev text; v_vigia int; v_dev uuid; v_retornou boolean; v_entregue boolean; v_txt text;
BEGIN
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso FOR UPDATE;
  IF NOT FOUND OR g.status = 'encerrado' THEN RETURN g.status; END IF;

  -- reposição entregue
  IF g.reposicao_entregue_em IS NULL AND EXISTS (
       SELECT 1 FROM pedidos r WHERE r.id = g.pedido_reposicao_id AND (r.estagio = 'entregue' OR r.entregue_em IS NOT NULL)
       UNION ALL SELECT 1 FROM vw_pedido_rastreio_vigente v WHERE v.pedido_id = g.pedido_reposicao_id AND coalesce(v.entregue,false)) THEN
    UPDATE garantia_caso SET reposicao_entregue_em = now() WHERE id = p_caso;
    PERFORM fn_garantia_fato(p_caso, 'reposicao.entregue', 'reposição entregue ao cliente');
  END IF;

  -- contestação concluída na fila: protocolo = nota
  IF g.variacao = 'nao_recebeu' AND g.contestacao_protocolo IS NULL THEN
    SELECT t.evidencia_texto INTO v_ev FROM processo_tarefa l JOIN processo_passo s ON s.id=l.passo_id JOIN sncf_tarefas t ON t.id=l.tarefa_id
      WHERE l.caso_tipo='garantia' AND l.caso_id=p_caso AND s.codigo='contestar_entrega' AND t.status='concluida' ORDER BY t.concluida_em DESC NULLS LAST LIMIT 1;
    IF v_ev IS NOT NULL THEN
      UPDATE garantia_caso SET contestacao_protocolo = btrim(v_ev) WHERE id = p_caso;
      PERFORM fn_garantia_fato(p_caso, 'correios.contestado', 'contestação aberta nos Correios: '||btrim(v_ev));
    END IF;
  END IF;

  SELECT * INTO g FROM garantia_caso WHERE id = p_caso;

  IF g.status = 'aberto' AND g.variacao = 'avariado_errado' THEN
    UPDATE garantia_caso SET status='duplicado', status_em=now() WHERE id=p_caso;
    PERFORM fn_garantia_fato(p_caso, 'garantia.duplicado', 'recebeu avariado/errado: recolher o pedido original');
  ELSIF g.status = 'aberto' THEN
    -- vigia do original
    SELECT bool_or(v.estado_canonico = 'devolucao'), bool_or(coalesce(v.entregue,false)) INTO v_retornou, v_entregue
      FROM vw_pedido_rastreio_vigente v WHERE v.pedido_id = g.pedido_origem_id;
    SELECT valor::int INTO v_vigia FROM processo_regra WHERE codigo='GAR-PRZ-VIGIA' AND ativo;
    IF coalesce(v_retornou,false) THEN
      v_dev := fn_garantia_abrir_devolucao(p_caso, 'entrega_falhou');
      UPDATE garantia_caso SET devolucao_id=v_dev, desfecho='original_retornou', status='encerrado', status_em=now(), encerrado_em=now() WHERE id=p_caso;
      PERFORM fn_garantia_fato(p_caso, 'garantia.original_retornou', 'original voltou ao remetente: devolução aberta sem reembolso');
    ELSIF g.contestacao_resposta = 'entrega_confirmada' OR g.cliente_recebeu_dois_em IS NOT NULL
          OR (NOT g.origem_entregue_na_abertura AND coalesce(v_entregue,false)) THEN
      UPDATE garantia_caso SET status='duplicado', status_em=now() WHERE id=p_caso;
      PERFORM fn_garantia_fato(p_caso, 'garantia.duplicado', CASE WHEN g.cliente_recebeu_dois_em IS NOT NULL THEN 'cliente recebeu os dois' WHEN g.contestacao_resposta='entrega_confirmada' THEN 'Correios confirmaram a entrega do original' ELSE 'rastreio do original marcou entregue' END||': recolher o duplicado');
    ELSIF g.contestacao_resposta = 'extravio'
          OR (g.reposicao_entregue_em IS NOT NULL AND v_vigia IS NOT NULL AND g.reposicao_entregue_em::date + v_vigia <= current_date) THEN
      UPDATE garantia_caso SET status='indenizacao', status_em=now() WHERE id=p_caso;
      PERFORM fn_garantia_fato(p_caso, 'garantia.extravio_confirmado', CASE WHEN g.contestacao_resposta='extravio' THEN 'Correios declararam extravio' ELSE 'vigia de '||v_vigia||' dias venceu sem sinal do original' END||': pedir indenização');
    END IF;
  END IF;

  SELECT * INTO g FROM garantia_caso WHERE id = p_caso;
  IF g.status = 'duplicado' AND g.devolucao_id IS NULL THEN
    SELECT t.evidencia_texto INTO v_ev FROM processo_tarefa l JOIN processo_passo s ON s.id=l.passo_id JOIN sncf_tarefas t ON t.id=l.tarefa_id
      WHERE l.caso_tipo='garantia' AND l.caso_id=p_caso AND s.codigo='recolher_duplicado' AND t.status='concluida' ORDER BY t.concluida_em DESC NULLS LAST LIMIT 1;
    IF v_ev IS NOT NULL THEN
      IF g.recolhimento_modo IS NULL THEN
        UPDATE garantia_caso SET recolhimento_modo = CASE WHEN v_ev ILIKE '%retir%' THEN 'retirada' ELSE 'postagem_reversa' END WHERE id=p_caso;
      END IF;
      v_dev := fn_garantia_abrir_devolucao(p_caso, 'entregue_devolucao');
      UPDATE garantia_caso SET devolucao_id=v_dev, desfecho='duplicado_recolhido', status='encerrado', status_em=now(), encerrado_em=now() WHERE id=p_caso;
      PERFORM fn_garantia_fato(p_caso, 'garantia.recolhimento_combinado', 'retorno combinado com o cliente ('||btrim(v_ev)||'): devolução aberta sem reembolso, frete Fetely');
    END IF;
  ELSIF g.status = 'indenizacao' THEN
    SELECT t.evidencia_texto INTO v_ev FROM processo_tarefa l JOIN processo_passo s ON s.id=l.passo_id JOIN sncf_tarefas t ON t.id=l.tarefa_id
      WHERE l.caso_tipo='garantia' AND l.caso_id=p_caso AND s.codigo='indenizacao_correios' AND t.status='concluida' ORDER BY t.concluida_em DESC NULLS LAST LIMIT 1;
    IF v_ev IS NOT NULL THEN
      IF g.indenizacao_resultado IS NULL THEN
        UPDATE garantia_caso SET indenizacao_resultado = CASE WHEN v_ev ~* '(negad|negativa|recus|indeferid)' THEN 'negada' ELSE 'recebida' END WHERE id=p_caso;
      END IF;
      SELECT * INTO g FROM garantia_caso WHERE id = p_caso;
      UPDATE garantia_caso SET desfecho = CASE WHEN g.indenizacao_resultado='negada' THEN 'extravio_negado' ELSE 'extravio_indenizado' END,
        status='encerrado', status_em=now(), encerrado_em=now() WHERE id=p_caso;
      v_txt := CASE WHEN g.indenizacao_resultado='negada' THEN 'indenização negada pelos Correios' ELSE 'indenização recebida'||coalesce(' (R$ '||to_char(g.indenizacao_valor,'FM999G990D00')||')','') END||': '||btrim(v_ev);
      PERFORM fn_garantia_fato(p_caso, 'garantia.encerrada', v_txt);
      IF g.devolucao_id IS NOT NULL THEN
        BEGIN
          PERFORM declarar_extravio_devolucao(g.devolucao_id, 'Extravio confirmado pela garantia: '||btrim(v_ev));
          PERFORM fn_garantia_fato(p_caso, 'garantia.extravio_declarado', 'extravio declarado na devolução (NF de perda segue sozinha)');
        EXCEPTION WHEN OTHERS THEN
          PERFORM fn_garantia_fato(p_caso, 'garantia.extravio_pendente', 'não foi possível declarar o extravio da devolução: '||SQLERRM);
        END;
      ELSE
        PERFORM fn_garantia_fato(p_caso, 'garantia.extravio_sem_devolucao', 'sem devolução aberta para o original: Declarar extravio não se aplica');
      END IF;
    END IF;
  END IF;
  SELECT status INTO v_txt FROM garantia_caso WHERE id = p_caso;
  RETURN v_txt;
END $$;

CREATE OR REPLACE FUNCTION public.fn_garantia_avancar_todos()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT id FROM garantia_caso WHERE status <> 'encerrado' LOOP
    BEGIN PERFORM fn_garantia_caso_avancar(r.id); n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'garantia % não avançou: %', r.id, SQLERRM; END;
  END LOOP;
  RETURN n;
END $$;

-- Abertura do caso (chamada pela criação do clone e pelo backfill)
CREATE OR REPLACE FUNCTION public.fn_garantia_caso_abrir(p_pedido_reposicao_id uuid, p_variacao text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; o record; v_motivo text; v_canal text; v_var text; v_id uuid; v_autor uuid; v_ent boolean;
BEGIN
  SELECT id INTO v_id FROM garantia_caso WHERE pedido_reposicao_id = p_pedido_reposicao_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  SELECT id, id_externo, pedido_origem_id, finalidade_clone INTO r FROM pedidos WHERE id = p_pedido_reposicao_id;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Pedido de reposição não encontrado.'; END IF;
  IF r.pedido_origem_id IS NULL THEN RAISE EXCEPTION 'Pedido % não é clone: a garantia precisa do pedido de origem.', r.id_externo; END IF;
  IF r.finalidade_clone IS DISTINCT FROM 'reposicao_garantia' THEN RAISE EXCEPTION 'Pedido % não é reposição em garantia.', r.id_externo; END IF;
  SELECT id, id_externo, origem INTO o FROM pedidos WHERE id = r.pedido_origem_id;
  v_canal := CASE WHEN o.origem = 'ecommerce' THEN 'b2c' WHEN o.origem = 'venda_direta' THEN 'site_sp' END;
  IF v_canal IS NULL THEN RAISE EXCEPTION 'Garantia só vale para pedido de origem B2C ou Site SP (% é %).', o.id_externo, o.origem; END IF;
  SELECT m.codigo, c.criado_por INTO v_motivo, v_autor FROM concessao_ocorrencia c JOIN motivos_concessao m ON m.id = c.motivo_id
    WHERE c.pedido_id = p_pedido_reposicao_id ORDER BY c.criado_em DESC LIMIT 1;
  v_var := coalesce(p_variacao, CASE WHEN v_motivo = 'extravio_transporte' THEN 'nao_recebeu' ELSE 'avariado_errado' END);
  SELECT coalesce(bool_or(coalesce(v.entregue,false)),false) INTO v_ent FROM vw_pedido_rastreio_vigente v WHERE v.pedido_id = o.id;
  INSERT INTO garantia_caso (pedido_origem_id, pedido_reposicao_id, canal, motivo_codigo, variacao, origem_entregue_na_abertura, criado_por)
  VALUES (o.id, r.id, v_canal, v_motivo, v_var, v_ent, coalesce(auth.uid(), v_autor))
  RETURNING id INTO v_id;
  PERFORM fn_garantia_fato(v_id, 'garantia.aberta', 'caso aberto ('||CASE v_var WHEN 'nao_recebeu' THEN 'cliente não recebeu' ELSE 'recebeu avariado ou errado' END||', motivo '||coalesce(v_motivo,'?')||')');
  PERFORM fn_garantia_caso_avancar(v_id);
  RETURN v_id;
END $$;

-- Conclusão de tarefa de garantia na fila avança o caso
CREATE OR REPLACE FUNCTION public.fn_trg_tarefa_garantia_avancar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_caso uuid;
BEGIN
  SELECT l.caso_id INTO v_caso FROM processo_tarefa l WHERE l.tarefa_id = NEW.id AND l.caso_tipo = 'garantia' LIMIT 1;
  IF v_caso IS NULL THEN RETURN NULL; END IF;
  IF coalesce(current_setting('app.processo_motor', true),'') = 'sim' THEN
    BEGIN PERFORM fn_garantia_caso_avancar(v_caso);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'garantia % não avançou: %', v_caso, SQLERRM; END;
  ELSE
    PERFORM fn_garantia_caso_avancar(v_caso);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_tarefa_garantia_avancar AFTER UPDATE OF status ON public.sncf_tarefas
  FOR EACH ROW WHEN (NEW.status = 'concluida' AND OLD.status IS DISTINCT FROM 'concluida')
  EXECUTE FUNCTION public.fn_trg_tarefa_garantia_avancar();

-- Ações da gaveta
CREATE OR REPLACE FUNCTION public.fn_garantia_pode_agir()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (has_role(auth.uid(),'super_admin'::app_role) OR EXISTS (
    SELECT 1 FROM processo_area_pessoa ap JOIN vinculos vv ON vv.pessoa_id = ap.pessoa_id
    WHERE ap.processo_id = (SELECT id FROM processos WHERE codigo='F-POP-006') AND ap.ativo AND vv.usuario_id = auth.uid()))
$$;

CREATE OR REPLACE FUNCTION public.fn_garantia_concluir_tarefa(p_caso uuid, p_passo text, p_nota text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_t uuid;
BEGIN
  SELECT l.tarefa_id INTO v_t FROM processo_tarefa l JOIN processo_passo s ON s.id = l.passo_id JOIN sncf_tarefas t ON t.id = l.tarefa_id
    WHERE l.caso_tipo='garantia' AND l.caso_id=p_caso AND s.codigo=p_passo AND l.fechada_em IS NULL AND t.status IN ('pendente','em_andamento','aguardando_terceiro') LIMIT 1;
  IF v_t IS NULL THEN RAISE EXCEPTION 'Não há tarefa aberta do passo "%" neste caso. Aguarde o processo abrir a tarefa.', p_passo; END IF;
  UPDATE sncf_tarefas SET status='concluida', concluida_em=now(), evidencia_texto=btrim(p_nota), updated_at=now() WHERE id = v_t;
END $$;

CREATE OR REPLACE FUNCTION public.garantia_registrar_resposta_correios(p_caso_id uuid, p_resposta text, p_nota text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso;
BEGIN
  IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Você não está entre as pessoas do processo de Devolução.'; END IF;
  IF p_resposta NOT IN ('extravio','entrega_confirmada') THEN RAISE EXCEPTION 'Resposta inválida: use extravio ou entrega confirmada.'; END IF;
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caso de garantia não encontrado.'; END IF;
  IF g.status <> 'aberto' OR g.variacao <> 'nao_recebeu' THEN RAISE EXCEPTION 'A resposta dos Correios só vale enquanto o caso vigia o original (status atual: %).', g.status; END IF;
  IF g.contestacao_resposta IS NOT NULL THEN RAISE EXCEPTION 'A resposta dos Correios já foi registrada (%).', replace(g.contestacao_resposta,'_',' '); END IF;
  UPDATE garantia_caso SET contestacao_resposta = p_resposta, contestacao_respondida_em = now() WHERE id = p_caso_id;
  PERFORM fn_garantia_fato(p_caso_id, 'correios.respondeu', 'Correios responderam: '||CASE p_resposta WHEN 'extravio' THEN 'extravio' ELSE 'entrega confirmada' END||coalesce(' — '||nullif(btrim(p_nota),''),''));
  PERFORM fn_garantia_caso_avancar(p_caso_id);
  PERFORM fn_processo_devolucao_avaliar(false);
  RETURN (SELECT to_jsonb(x) FROM garantia_caso x WHERE id = p_caso_id);
END $$;

CREATE OR REPLACE FUNCTION public.garantia_cliente_recebeu_os_dois(p_caso_id uuid, p_nota text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso;
BEGIN
  IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Você não está entre as pessoas do processo de Devolução.'; END IF;
  IF coalesce(length(btrim(p_nota)),0) < 3 THEN RAISE EXCEPTION 'Escreva como o cliente avisou.'; END IF;
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caso de garantia não encontrado.'; END IF;
  IF g.status <> 'aberto' THEN RAISE EXCEPTION 'O caso não está mais vigiando o original (status atual: %).', g.status; END IF;
  UPDATE garantia_caso SET cliente_recebeu_dois_em = now() WHERE id = p_caso_id;
  PERFORM fn_garantia_fato(p_caso_id, 'garantia.cliente_recebeu_dois', 'SAC: cliente recebeu os dois — '||btrim(p_nota));
  PERFORM fn_garantia_caso_avancar(p_caso_id);
  PERFORM fn_processo_devolucao_avaliar(false);
  RETURN (SELECT to_jsonb(x) FROM garantia_caso x WHERE id = p_caso_id);
END $$;

CREATE OR REPLACE FUNCTION public.garantia_concluir_recolhimento(p_caso_id uuid, p_modo text, p_nota text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso;
BEGIN
  IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Você não está entre as pessoas do processo de Devolução.'; END IF;
  IF p_modo NOT IN ('retirada','postagem_reversa') THEN RAISE EXCEPTION 'Escolha retirada ou postagem reversa.'; END IF;
  IF coalesce(length(btrim(p_nota)),0) < 3 THEN RAISE EXCEPTION 'Escreva o que foi combinado com o cliente.'; END IF;
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso_id;
  IF g.status IS DISTINCT FROM 'duplicado' THEN RAISE EXCEPTION 'O caso não está no passo de recolher o duplicado.'; END IF;
  UPDATE garantia_caso SET recolhimento_modo = p_modo WHERE id = p_caso_id;
  PERFORM fn_garantia_concluir_tarefa(p_caso_id, 'recolher_duplicado', CASE p_modo WHEN 'retirada' THEN 'Retirada' ELSE 'Postagem reversa' END||': '||btrim(p_nota));
  PERFORM fn_processo_devolucao_avaliar(false);
  RETURN (SELECT to_jsonb(x) FROM garantia_caso x WHERE id = p_caso_id);
END $$;

CREATE OR REPLACE FUNCTION public.garantia_concluir_indenizacao(p_caso_id uuid, p_resultado text, p_valor numeric, p_nota text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g garantia_caso;
BEGIN
  IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Você não está entre as pessoas do processo de Devolução.'; END IF;
  IF p_resultado NOT IN ('recebida','negada') THEN RAISE EXCEPTION 'Informe se a indenização foi recebida ou negada.'; END IF;
  IF p_resultado = 'recebida' AND coalesce(p_valor,0) <= 0 THEN RAISE EXCEPTION 'Informe o valor recebido dos Correios.'; END IF;
  IF coalesce(length(btrim(p_nota)),0) < 3 THEN RAISE EXCEPTION 'Escreva o que os Correios responderam.'; END IF;
  SELECT * INTO g FROM garantia_caso WHERE id = p_caso_id;
  IF g.status IS DISTINCT FROM 'indenizacao' THEN RAISE EXCEPTION 'O caso não está no passo de indenização.'; END IF;
  UPDATE garantia_caso SET indenizacao_resultado = p_resultado, indenizacao_valor = CASE WHEN p_resultado='recebida' THEN p_valor END WHERE id = p_caso_id;
  PERFORM fn_garantia_concluir_tarefa(p_caso_id, 'indenizacao_correios', btrim(p_nota));
  PERFORM fn_processo_devolucao_avaliar(false);
  RETURN (SELECT to_jsonb(x) FROM garantia_caso x WHERE id = p_caso_id);
END $$;

-- Leitura para as gavetas
CREATE VIEW public.vw_garantia_caso WITH (security_invoker = true) AS
SELECT g.id, g.pedido_origem_id, o.id_externo origem_id_externo, g.pedido_reposicao_id, r.id_externo reposicao_id_externo,
  g.canal, g.motivo_codigo, m.nome motivo_nome, g.variacao, g.status, g.status_em, g.reposicao_entregue_em,
  g.contestacao_protocolo, g.contestacao_resposta, g.contestacao_respondida_em, g.cliente_recebeu_dois_em,
  g.recolhimento_modo, g.indenizacao_resultado, g.indenizacao_valor, g.desfecho, g.devolucao_id, d.numero devolucao_numero,
  g.criado_em, g.encerrado_em,
  coalesce((SELECT string_agg(s.nome, ' · ' ORDER BY s.ordem) FROM processo_tarefa l JOIN processo_passo s ON s.id=l.passo_id
            WHERE l.caso_tipo='garantia' AND l.caso_id=g.id AND l.fechada_em IS NULL),
           CASE WHEN g.status='aberto' AND g.variacao='nao_recebeu' THEN 'Vigiar o pedido original' END) passo_atual
FROM garantia_caso g JOIN pedidos o ON o.id=g.pedido_origem_id JOIN pedidos r ON r.id=g.pedido_reposicao_id
LEFT JOIN motivos_concessao m ON m.codigo=g.motivo_codigo LEFT JOIN devolucao d ON d.id=g.devolucao_id;
GRANT SELECT ON public.vw_garantia_caso TO authenticated, service_role;

-- Motor: devidas ganham os passos da garantia; reembolsar nunca abre para devolução da garantia
DO $do$
DECLARE d text; a text;
BEGIN
  d := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  a := 'from dev where not coalesce(e6_ressarcida,false) and (';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora reembolsar não encontrada'; END IF;
  d := replace(d, a, 'from dev where not coalesce(e6_ressarcida,false) and not exists (select 1 from devolucao gd where gd.id=dev.id and gd.garantia_caso_id is not null) and (');
  a := E'>= (select g.valor::int from processo_regra g where g.codigo=''TIK-LEMBRETE-ARQUIVO'' and g.ativo)\n$function$';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora final das devidas não encontrada'; END IF;
  d := replace(d, a, E'>= (select g.valor::int from processo_regra g where g.codigo=''TIK-LEMBRETE-ARQUIVO'' and g.ativo)
union all
select v.passo, g.canal, ''garantia''::text, g.id, o.id_externo||'' → ''||r.id_externo, v.titulo, v.descricao, v.base
  from garantia_caso g join pedidos o on o.id=g.pedido_origem_id join pedidos r on r.id=g.pedido_reposicao_id
  cross join lateral (values
    (''contestar_entrega'', ''Garantia — contestar a entrega nos Correios · ''||o.id_externo,
      ''Cliente diz que não recebeu ''||o.id_externo||'' (reposto por ''||r.id_externo||E'').\nO que fazer: abrir a contestação de entrega nos Correios para o pedido original. Concluir com o número do protocolo; a resposta dos Correios é registrada na gaveta do pedido (bloco Garantia).'',
      g.criado_em::date, g.variacao=''nao_recebeu'' and g.contestacao_protocolo is null),
    (''acompanhar_reposicao'', ''Garantia — acompanhar a entrega da reposição · ''||r.id_externo,
      ''Reposição ''||r.id_externo||'' do pedido ''||o.id_externo||E''.\nFecha sozinha quando a reposição for entregue.'',
      g.criado_em::date, g.reposicao_entregue_em is null),
    (''recolher_duplicado'', ''Garantia — combinar o retorno do duplicado · ''||o.id_externo,
      ''O cliente ficou com ''||o.id_externo||'' e ''||r.id_externo||E''.\nO que fazer: combinar retirada ou postagem reversa (frete por conta da Fetely). Concluir na gaveta do pedido (bloco Garantia) escolhendo o modo; a devolução do original abre sem reembolso.'',
      g.status_em::date, g.status=''duplicado'' and g.devolucao_id is null),
    (''indenizacao_correios'', ''Garantia — pedir a indenização aos Correios · ''||o.id_externo,
      ''Extravio confirmado do pedido ''||o.id_externo||coalesce('' (protocolo ''||g.contestacao_protocolo||'')'','''')||E''.\nO que fazer: pedir a indenização aos Correios. Concluir na gaveta do pedido (bloco Garantia) com o valor recebido ou a negativa.'',
      g.status_em::date, g.status=''indenizacao'')
  ) v(passo, titulo, descricao, base, vale)
  where g.status <> ''encerrado'' and v.vale
$function$');
  EXECUTE d;

  d := pg_get_functiondef('public.fn_processo_devolucao_avaliar(boolean,boolean)'::regprocedure);
  a := 'SELECT id INTO v_proc FROM processos WHERE codigo=''F-POP-006'';';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora do avaliar não encontrada'; END IF;
  d := replace(d, a, a || E'\n  IF NOT p_dry_run THEN PERFORM public.fn_garantia_avancar_todos(); END IF;');
  EXECUTE d;

  d := pg_get_functiondef('public.processo_andamento_registrar(text,uuid,uuid,date)'::regprocedure);
  a := 'SELECT pedido_id INTO v_ped FROM transp_rastreio_nf WHERE id=v_caso;';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora do andamento não encontrada'; END IF;
  d := replace(d, a, a || E'\n  ELSIF v_tipo=''garantia'' THEN\n    SELECT pedido_origem_id, devolucao_id INTO v_ped, v_dev FROM garantia_caso WHERE id=v_caso;');
  EXECUTE d;
END $do$;

-- criar_pedido_venda_direta ganha p_finalidade_clone
DO $do$
DECLARE d text; a text;
BEGIN
  d := pg_get_functiondef('public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid)'::regprocedure);
  a := 'p_pedido_origem_id uuid DEFAULT NULL::uuid)';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora assinatura'; END IF;
  d := replace(d, a, 'p_pedido_origem_id uuid DEFAULT NULL::uuid, p_finalidade_clone text DEFAULT NULL::text)');
  a := E'IF v_origem.id IS NULL THEN RAISE EXCEPTION ''Pedido de origem do clone nao encontrado.'' USING ERRCODE=''22023''; END IF;\n  END IF;';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora origem'; END IF;
  d := replace(d, a, a || E'
  -- 10/12/2026 DEV-REPOSICAO-GARANTIA: finalidade do clone.
  IF p_finalidade_clone IS NOT NULL THEN
    IF p_pedido_origem_id IS NULL THEN RAISE EXCEPTION ''A finalidade só vale para clone: informe o pedido de origem.'' USING ERRCODE=''22023''; END IF;
    IF p_finalidade_clone NOT IN (''reposicao_garantia'',''bonificacao'',''nova_venda'') THEN RAISE EXCEPTION ''Finalidade do clone inválida: %.'', p_finalidade_clone USING ERRCODE=''22023''; END IF;
    IF p_finalidade_clone IN (''reposicao_garantia'',''bonificacao'') AND p_pagamento <> ''bonificacao'' THEN RAISE EXCEPTION ''Este clone é bonificação: o pagamento deve ser Bonificação.'' USING ERRCODE=''22023''; END IF;
    IF p_finalidade_clone = ''reposicao_garantia'' AND NOT EXISTS (SELECT 1 FROM motivos_concessao mc WHERE mc.ativo AND mc.codigo = coalesce(nullif(btrim(coalesce(p_bonificacao->>''motivo'','''')),''''),''brinde'') AND (mc.cobravel_de_terceiro OR mc.responsavel_tipo <> ''interno'')) THEN
      RAISE EXCEPTION ''Reposição em garantia exige motivo de prejuízo (extravio, avaria, erro de expedição...).'' USING ERRCODE=''22023'';
    END IF;
  END IF;');
  a := 'UPDATE pedidos SET pedido_origem_id = v_origem.id WHERE id = v_pedido;';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora update origem'; END IF;
  d := replace(d, a, 'UPDATE pedidos SET pedido_origem_id = v_origem.id, finalidade_clone = p_finalidade_clone WHERE id = v_pedido;');
  a := 'v_conc := public.conceder_bonificacao(v_parceiro, ''pedido_bonificado'', v_bonif_motivo, v_bonif_aut, NULL, v_pedido, NULL, v_bonif_obs);';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora concessao'; END IF;
  d := replace(d, a, a || E'
    IF p_pedido_origem_id IS NOT NULL THEN
      UPDATE concessao_ocorrencia SET pedido_origem_id = p_pedido_origem_id WHERE pedido_id = v_pedido AND pedido_origem_id IS NULL;
    END IF;
    IF p_finalidade_clone = ''reposicao_garantia'' THEN PERFORM public.fn_garantia_caso_abrir(v_pedido); END IF;');
  DROP FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid);
  EXECUTE d;
END $do$;
REVOKE ALL ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.criar_pedido_venda_direta(jsonb,jsonb,jsonb,text,text,uuid,uuid,jsonb,boolean,date,uuid,text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_garantia_fato(uuid,text,text), public.fn_garantia_abrir_devolucao(uuid,text), public.fn_garantia_caso_avancar(uuid),
  public.fn_garantia_avancar_todos(), public.fn_garantia_caso_abrir(uuid,text), public.fn_trg_tarefa_garantia_avancar(), public.fn_garantia_concluir_tarefa(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_garantia_fato(uuid,text,text), public.fn_garantia_abrir_devolucao(uuid,text), public.fn_garantia_caso_avancar(uuid),
  public.fn_garantia_avancar_todos(), public.fn_garantia_caso_abrir(uuid,text), public.fn_garantia_concluir_tarefa(uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_garantia_pode_agir(), public.garantia_registrar_resposta_correios(uuid,text,text), public.garantia_cliente_recebeu_os_dois(uuid,text),
  public.garantia_concluir_recolhimento(uuid,text,text), public.garantia_concluir_indenizacao(uuid,text,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_garantia_pode_agir(), public.garantia_registrar_resposta_correios(uuid,text,text), public.garantia_cliente_recebeu_os_dois(uuid,text),
  public.garantia_concluir_recolhimento(uuid,text,text), public.garantia_concluir_indenizacao(uuid,text,numeric,text) TO authenticated, service_role;