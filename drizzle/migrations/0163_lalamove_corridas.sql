SET LOCAL lock_timeout = '3s';

ALTER TABLE public.transportadora_perfil DROP CONSTRAINT transportadora_perfil_modo_custo_check;
ALTER TABLE public.transportadora_perfil ADD CONSTRAINT transportadora_perfil_modo_custo_check
  CHECK (modo_custo = ANY (ARRAY['fatura_planilha','api_cte','lancamento_postagem','sem_custo','relatorio_corridas']));

ALTER TABLE public.mesa_sp_executor ADD COLUMN transportadora_id uuid REFERENCES public.parceiros_comerciais(id);

DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.parceiros_comerciais
   WHERE (razao_social ILIKE '%lalamove%' OR nome_fantasia ILIKE '%lalamove%') AND 'transportadora' = ANY(coalesce(tipos,'{}'))
   ORDER BY created_at LIMIT 1;
  IF v_id IS NULL THEN
    INSERT INTO public.parceiros_comerciais (razao_social, nome_fantasia, tipo, tipos, tipo_pessoa, ativo, origem, observacao)
    VALUES ('LALAMOVE', 'Lalamove', 'pj', ARRAY['transportadora'], 'PJ', true, 'manual',
            'Transportadora por corrida (app). Custo vem do relatório de corridas importado na Logística.')
    RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.transportadora_perfil (transportadora_id, modo_custo, modo_rastreio, tem_tabela_preco, tem_cotacao_api,
                                            importa_fatura, importa_rastreio, canais, ativo, observacao)
  VALUES (v_id, 'relatorio_corridas', 'sem_rastreio', false, false, false, false, ARRAY['b2c'], true,
          'Lalamove: cobra por corrida no app (sem fatura nem rastreio). Custo vem do relatório mensal de corridas (xlsx) importado em Logística › Custos & Faturas › Lalamove; cada corrida é vinculada ao(s) pedido(s) entregue(s).')
  ON CONFLICT (transportadora_id) DO UPDATE SET modo_custo = EXCLUDED.modo_custo, modo_rastreio = EXCLUDED.modo_rastreio,
    canais = EXCLUDED.canais, importa_fatura = false, observacao = EXCLUDED.observacao, updated_at = now();
  UPDATE public.mesa_sp_executor SET transportadora_id = v_id WHERE codigo = 'LALAMOVE';
END $$;

ALTER TABLE public.pedido_eventos DROP CONSTRAINT pedido_eventos_tipo_evento_check;
ALTER TABLE public.pedido_eventos ADD CONSTRAINT pedido_eventos_tipo_evento_check CHECK (tipo_evento = ANY (ARRAY['mesa_aguardando_item','mesa_item_chegou','bling_reenvio','alterado','anotacao','atencao_limpa','atencao_marcada','cancelado','credito_pendente_cliente','em_transporte','entregue','erro_automacao','faturado','itens_editados','msg_comercial','msg_sops','mudou_estagio','outro','pagamento_confirmado','alerta_disparado','pedido_clonado','pedido_substituicao','devolucao','baixa_por_perda','devolucao_estornada','urgencia_alterada','xpm_push_forcado','xpm_cancelamento_declarado','ancora_declarada','bling_enviado','roteado_mesa_sp','mesa_separacao_iniciada','mesa_conferencia_ok','mesa_conferencia_divergencia','mesa_embalado','mesa_despachado','devolucao_recebida','devolucao_reversa','devolucao_recebimento_estornado','mesa_devolvido_fila','mesa_encerrado_cancelamento','cd_expedicao_escolhido','mesa_conferencia_iniciada','mesa_voltou_separacao','mesa_movido','mesa_documentos_ok','mesa_nf_solicitada','mesa_rastreio_registrado','cd_falta_aceita','cd_falta_corrigida','mesa_modal_trocado','mesa_postagem_agencia','mesa_rastreio_substituido','rastreio_substituido','shopify_rastreio_atualizado','instrucao_expedicao_definida','instrucao_expedicao_lida','coerencia_ok','corrida_vinculada','executor_corrigido'])) NOT VALID;

CREATE TABLE public.transportadora_corrida_importacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transportadora_id uuid NOT NULL REFERENCES public.parceiros_comerciais(id),
  arquivo_nome text NOT NULL,
  periodo_ini date, periodo_fim date,
  linhas integer NOT NULL DEFAULT 0, novas integer NOT NULL DEFAULT 0, existentes integer NOT NULL DEFAULT 0,
  importado_por uuid, importado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.transportadora_corrida_importacao (transportadora_id, importado_em DESC);

CREATE TABLE public.transportadora_corrida (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transportadora_id uuid NOT NULL REFERENCES public.parceiros_comerciais(id),
  codigo_externo text NOT NULL,
  status text NOT NULL CHECK (status IN ('concluida','cancelada')),
  criada_em timestamptz NOT NULL,
  coleta_em timestamptz, concluida_em timestamptz, cancelada_em timestamptz,
  veiculo text, cidade text, origem_endereco text, destino_endereco text,
  destino_cep text CHECK (destino_cep IS NULL OR destino_cep ~ '^\d{8}$'),
  distancia_km numeric(10,2), paradas integer,
  valor_total numeric(12,2) NOT NULL DEFAULT 0,
  componentes jsonb NOT NULL DEFAULT '{}'::jsonb,
  observacao text,
  classificacao text NOT NULL DEFAULT 'a_classificar' CHECK (classificacao IN ('pedido','interna','a_classificar')),
  importacao_id uuid REFERENCES public.transportadora_corrida_importacao(id),
  linha_original jsonb,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transportadora_id, codigo_externo)
);
CREATE INDEX ON public.transportadora_corrida (importacao_id);
CREATE INDEX ON public.transportadora_corrida (criada_em);
CREATE INDEX ON public.transportadora_corrida (destino_cep);

CREATE TABLE public.transportadora_corrida_pedido (
  corrida_id uuid NOT NULL REFERENCES public.transportadora_corrida(id) ON DELETE CASCADE,
  pedido_id uuid NOT NULL REFERENCES public.pedidos(id),
  valor_rateado numeric(12,2) NOT NULL CHECK (valor_rateado >= 0),
  criterio text NOT NULL CHECK (criterio IN ('unico','valor_pedido','manual')),
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('auto','manual')),
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (corrida_id, pedido_id)
);
CREATE INDEX ON public.transportadora_corrida_pedido (pedido_id);

GRANT SELECT ON public.transportadora_corrida_importacao, public.transportadora_corrida, public.transportadora_corrida_pedido TO authenticated;
GRANT ALL ON public.transportadora_corrida_importacao, public.transportadora_corrida, public.transportadora_corrida_pedido TO service_role;
ALTER TABLE public.transportadora_corrida_importacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transportadora_corrida ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transportadora_corrida_pedido ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.transportadora_corrida_importacao FOR SELECT TO authenticated USING (true);
CREATE POLICY "leitura autenticada" ON public.transportadora_corrida FOR SELECT TO authenticated USING (true);
CREATE POLICY "leitura autenticada" ON public.transportadora_corrida_pedido FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.fn_corrida_checar_rateio(p_corrida uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE c record; v_soma numeric; v_n int;
BEGIN
  SELECT id, codigo_externo, classificacao, valor_total INTO c FROM transportadora_corrida WHERE id = p_corrida;
  IF c.id IS NULL THEN RETURN; END IF;
  SELECT coalesce(sum(valor_rateado),0), count(*) INTO v_soma, v_n FROM transportadora_corrida_pedido WHERE corrida_id = p_corrida;
  IF c.classificacao = 'pedido' AND (v_n = 0 OR v_soma <> c.valor_total) THEN
    RAISE EXCEPTION 'Corrida %: rateio (R$ %) diferente do valor da corrida (R$ %).', c.codigo_externo, v_soma, c.valor_total;
  END IF;
  IF c.classificacao <> 'pedido' AND v_n > 0 THEN
    RAISE EXCEPTION 'Corrida % está como % mas tem pedido vinculado.', c.codigo_externo, c.classificacao;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.fn_trg_corrida_rateio() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'transportadora_corrida' THEN
    PERFORM fn_corrida_checar_rateio(NEW.id);
  ELSE
    PERFORM fn_corrida_checar_rateio(CASE WHEN TG_OP = 'DELETE' THEN OLD.corrida_id ELSE NEW.corrida_id END);
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER trg_corrida_rateio AFTER INSERT OR UPDATE ON public.transportadora_corrida
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fn_trg_corrida_rateio();
CREATE CONSTRAINT TRIGGER trg_corrida_pedido_rateio AFTER INSERT OR UPDATE OR DELETE ON public.transportadora_corrida_pedido
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fn_trg_corrida_rateio();

CREATE OR REPLACE FUNCTION public.fn_corrida_ratear(p_total numeric, p_pesos numeric[]) RETURNS numeric[]
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE n int := coalesce(array_length(p_pesos,1),0); t bigint := round(p_total*100); s numeric := 0;
        w numeric[]; base bigint[]; resto numeric[]; falta bigint; i int; out numeric[] := '{}'; r record;
BEGIN
  IF n = 0 THEN RETURN out; END IF;
  FOR i IN 1..n LOOP s := s + greatest(coalesce(p_pesos[i],0),0); END LOOP;
  FOR i IN 1..n LOOP w[i] := CASE WHEN s > 0 THEN greatest(coalesce(p_pesos[i],0),0) ELSE 1 END; END LOOP;
  IF s <= 0 THEN s := n; END IF;
  falta := t;
  FOR i IN 1..n LOOP base[i] := floor(t * w[i] / s); resto[i] := t * w[i] / s - base[i]; falta := falta - base[i]; END LOOP;
  FOR r IN SELECT k FROM generate_subscripts(resto,1) k ORDER BY resto[k] DESC, k LIMIT falta LOOP
    base[r.k] := base[r.k] + 1;
  END LOOP;
  FOR i IN 1..n LOOP out := out || (base[i]::numeric/100); END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.fn_corrida_importar(p_transportadora_id uuid, p_arquivo text, p_periodo_ini date, p_periodo_fim date, p_linhas jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_imp uuid; v_n int; v_novas int; v_exist int;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão para importar corridas.' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM transportadora_perfil WHERE transportadora_id = p_transportadora_id AND modo_custo = 'relatorio_corridas') THEN
    RAISE EXCEPTION 'Transportadora não usa relatório de corridas.';
  END IF;
  IF jsonb_typeof(p_linhas) <> 'array' OR jsonb_array_length(p_linhas) = 0 THEN RAISE EXCEPTION 'Arquivo sem corridas.'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_linhas) l WHERE nullif(btrim(l->>'codigo_externo'),'') IS NULL OR l->>'criada_em' IS NULL OR l->>'status' NOT IN ('concluida','cancelada')) THEN
    RAISE EXCEPTION 'Há linha sem código, data ou status válido.';
  END IF;
  IF (SELECT count(*) <> count(DISTINCT btrim(l->>'codigo_externo')) FROM jsonb_array_elements(p_linhas) l) THEN
    RAISE EXCEPTION 'Código de corrida repetido no arquivo.';
  END IF;

  INSERT INTO transportadora_corrida_importacao (transportadora_id, arquivo_nome, periodo_ini, periodo_fim, importado_por)
  VALUES (p_transportadora_id, coalesce(nullif(btrim(p_arquivo),''),'(sem nome)'), p_periodo_ini, p_periodo_fim, v_uid) RETURNING id INTO v_imp;

  WITH src AS (
    SELECT * FROM jsonb_to_recordset(p_linhas) AS x(codigo_externo text, status text, criada_em timestamptz, coleta_em timestamptz,
      concluida_em timestamptz, cancelada_em timestamptz, veiculo text, cidade text, origem_endereco text, destino_endereco text,
      destino_cep text, distancia_km numeric, paradas integer, valor_total numeric, componentes jsonb, observacao text, linha_original jsonb)
  ), up AS (
    INSERT INTO transportadora_corrida AS t (transportadora_id, codigo_externo, status, criada_em, coleta_em, concluida_em, cancelada_em,
      veiculo, cidade, origem_endereco, destino_endereco, destino_cep, distancia_km, paradas, valor_total, componentes, observacao,
      importacao_id, linha_original)
    SELECT p_transportadora_id, btrim(codigo_externo), status, criada_em, coleta_em, concluida_em, cancelada_em, veiculo, cidade,
      origem_endereco, destino_endereco, nullif(regexp_replace(coalesce(destino_cep,''),'\D','','g'),''), distancia_km, paradas,
      round(abs(coalesce(valor_total,0)),2), coalesce(componentes,'{}'::jsonb), observacao, v_imp, linha_original
    FROM src
    ON CONFLICT (transportadora_id, codigo_externo) DO UPDATE SET
      status = EXCLUDED.status, criada_em = EXCLUDED.criada_em, coleta_em = EXCLUDED.coleta_em, concluida_em = EXCLUDED.concluida_em,
      cancelada_em = EXCLUDED.cancelada_em, veiculo = EXCLUDED.veiculo, cidade = EXCLUDED.cidade, origem_endereco = EXCLUDED.origem_endereco,
      destino_endereco = EXCLUDED.destino_endereco, destino_cep = EXCLUDED.destino_cep, distancia_km = EXCLUDED.distancia_km,
      paradas = EXCLUDED.paradas, valor_total = EXCLUDED.valor_total, componentes = EXCLUDED.componentes,
      observacao = EXCLUDED.observacao, linha_original = EXCLUDED.linha_original, atualizado_em = now()
    WHERE t.classificacao = 'a_classificar'
    RETURNING (xmax = 0) AS nova
  )
  SELECT count(*) FILTER (WHERE nova) INTO v_novas FROM up;
  v_n := jsonb_array_length(p_linhas);
  v_exist := v_n - v_novas;
  UPDATE transportadora_corrida_importacao SET linhas = v_n, novas = v_novas, existentes = v_exist WHERE id = v_imp;
  RETURN jsonb_build_object('ok', true, 'importacao_id', v_imp, 'linhas', v_n, 'novas', v_novas, 'existentes', v_exist);
END $$;

CREATE OR REPLACE FUNCTION public.fn_pedido_endereco_cep_numero(p_pedido_id uuid, OUT cep text, OUT numero text)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT nullif(regexp_replace(coalesce(nullif(p.endereco_entrega->>'cep',''), pc.cep, ''),'\D','','g'),''),
         nullif(btrim(coalesce(nullif(p.endereco_entrega->>'numero',''), pc.numero, '')),'')
  FROM pedidos p LEFT JOIN parceiros_comerciais pc ON pc.id = p.parceiro_id WHERE p.id = p_pedido_id
$$;

CREATE OR REPLACE FUNCTION public.fn_corrida_sugestoes(p_importacao_id uuid)
RETURNS TABLE (corrida_id uuid, codigo_externo text, criada_em timestamptz, destino_endereco text, destino_cep text,
               valor_total numeric, sugestao text, motivo text, candidatos jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.tem_permissao('tela.logistica', auth.uid()) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  RETURN QUERY
  WITH cor AS (
    SELECT c.* FROM transportadora_corrida c
     WHERE (p_importacao_id IS NULL OR c.importacao_id = p_importacao_id)
       AND c.classificacao = 'a_classificar'
       AND NOT EXISTS (SELECT 1 FROM transportadora_corrida_pedido v WHERE v.corrida_id = c.id)
  ), cd AS (
    SELECT cor.id, min(d.nome) AS cd_nome FROM cor JOIN centro_distribuicao d
      ON d.cep IS NOT NULL AND regexp_replace(d.cep,'\D','','g') = cor.destino_cep
     AND (d.numero IS NULL OR cor.destino_endereco ~ ('(^|\D)' || d.numero || '(\D|$)'))
    GROUP BY cor.id
  ), cand AS (
    SELECT cor.id, p.id AS pedido_id, p.id_externo, p.valor_liquido, max(e.criado_em) AS despachado_em,
           EXISTS (SELECT 1 FROM transportadora_corrida_pedido v WHERE v.pedido_id = p.id) AS ja_vinculado
      FROM cor
      JOIN pedido_eventos e ON e.tipo_evento = 'mesa_despachado' AND upper(e.metadata->>'modal') = 'FRETE_FETELY'
       AND e.criado_em BETWEEN cor.criada_em - interval '3 days' AND cor.criada_em + interval '3 days'
      JOIN pedidos p ON p.id = e.pedido_id AND p.cancelado_em IS NULL
      CROSS JOIN LATERAL fn_pedido_endereco_cep_numero(p.id) en
     WHERE cor.destino_cep IS NOT NULL AND en.cep = cor.destino_cep AND en.numero IS NOT NULL
       AND cor.destino_endereco ~ ('(^|\D)' || regexp_replace(en.numero,'\W','','g') || '(\D|$)')
     GROUP BY cor.id, p.id, p.id_externo, p.valor_liquido
  ), agg AS (
    SELECT cand.id, jsonb_agg(jsonb_build_object('pedido_id', cand.pedido_id, 'id_externo', cand.id_externo,
             'valor_liquido', cand.valor_liquido, 'despachado_em', cand.despachado_em, 'ja_vinculado', cand.ja_vinculado)
             ORDER BY cand.despachado_em) AS lista, count(*) AS n
      FROM cand GROUP BY cand.id
  )
  SELECT cor.id, cor.codigo_externo, cor.criada_em, cor.destino_endereco, cor.destino_cep, cor.valor_total,
    CASE WHEN cd.id IS NOT NULL THEN 'a_classificar' WHEN agg.n IS NOT NULL THEN 'pedido' ELSE 'sem_candidato' END,
    CASE WHEN cd.id IS NOT NULL THEN 'Destino é ' || cd.cd_nome || ' (retorno/interna)'
         WHEN agg.n = 1 THEN 'CEP e número batem com 1 pedido despachado ±3 dias'
         WHEN agg.n > 1 THEN agg.n || ' pedidos no mesmo endereço ±3 dias: rateio por valor'
         WHEN cor.destino_cep IS NULL THEN 'Destino sem CEP no relatório'
         ELSE 'Nenhum pedido Frete Fetely com o mesmo CEP e número ±3 dias' END,
    CASE WHEN cd.id IS NOT NULL THEN '[]'::jsonb ELSE coalesce(agg.lista,'[]'::jsonb) END
  FROM cor LEFT JOIN cd ON cd.id = cor.id LEFT JOIN agg ON agg.id = cor.id
  ORDER BY cor.criada_em;
END $$;

CREATE OR REPLACE FUNCTION public.fn_corrida_vincular(p_corrida_id uuid, p_pedidos uuid[], p_criterio text, p_classificacao text, p_origem text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); c record; v_pesos numeric[]; v_vals numeric[]; i int; p record; v_entregues int := 0; v_exec text;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão para vincular corridas.' USING ERRCODE='42501'; END IF;
  IF p_classificacao NOT IN ('pedido','interna','a_classificar') THEN RAISE EXCEPTION 'Classificação inválida: %', p_classificacao; END IF;
  IF p_origem NOT IN ('auto','manual') THEN RAISE EXCEPTION 'Origem inválida: %', p_origem; END IF;
  SELECT * INTO c FROM transportadora_corrida WHERE id = p_corrida_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Corrida não encontrada.'; END IF;
  IF EXISTS (SELECT 1 FROM transportadora_corrida_pedido WHERE corrida_id = c.id) THEN
    RAISE EXCEPTION 'Corrida % já tem pedido vinculado — desvincule antes.', c.codigo_externo;
  END IF;

  IF p_classificacao <> 'pedido' THEN
    IF coalesce(array_length(p_pedidos,1),0) > 0 THEN RAISE EXCEPTION 'Corrida % sem pedido não leva lista de pedidos.', p_classificacao; END IF;
    UPDATE transportadora_corrida SET classificacao = p_classificacao, atualizado_em = now() WHERE id = c.id;
    RETURN jsonb_build_object('ok', true, 'classificacao', p_classificacao);
  END IF;

  IF coalesce(array_length(p_pedidos,1),0) = 0 THEN RAISE EXCEPTION 'Escolha ao menos um pedido.'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_pedidos) x) <> array_length(p_pedidos,1) THEN RAISE EXCEPTION 'Pedido repetido na lista.'; END IF;
  IF p_criterio NOT IN ('unico','valor_pedido','manual') THEN RAISE EXCEPTION 'Critério inválido: %', p_criterio; END IF;
  IF p_criterio = 'unico' AND array_length(p_pedidos,1) <> 1 THEN RAISE EXCEPTION 'Critério único exige exatamente um pedido.'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_pedidos) x WHERE NOT EXISTS (SELECT 1 FROM pedidos WHERE id = x AND cancelado_em IS NULL)) THEN
    RAISE EXCEPTION 'Pedido inexistente ou cancelado na lista.';
  END IF;

  SELECT array_agg(CASE WHEN p_criterio = 'valor_pedido' THEN coalesce(pd.valor_liquido,0) ELSE 1 END ORDER BY o.ord)
    INTO v_pesos FROM unnest(p_pedidos) WITH ORDINALITY o(id, ord) JOIN pedidos pd ON pd.id = o.id;
  v_vals := fn_corrida_ratear(c.valor_total, v_pesos);

  SELECT codigo INTO v_exec FROM mesa_sp_executor WHERE transportadora_id = c.transportadora_id ORDER BY ordem LIMIT 1;

  UPDATE transportadora_corrida SET classificacao = 'pedido', atualizado_em = now() WHERE id = c.id;
  FOR i IN 1..array_length(p_pedidos,1) LOOP
    INSERT INTO transportadora_corrida_pedido (corrida_id, pedido_id, valor_rateado, criterio, origem, criado_por)
    VALUES (c.id, p_pedidos[i], v_vals[i], p_criterio, p_origem, v_uid);

    SELECT id, id_externo, estagio, origem, canal INTO p FROM pedidos WHERE id = p_pedidos[i];
    INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
    VALUES (p.id, 'corrida_vinculada',
            'Corrida ' || coalesce(v_exec,'') || ' #' || c.codigo_externo || ' vinculada (R$ ' || to_char(v_vals[i],'FM999990.00') || ')',
            jsonb_build_object('executor', v_exec, 'referencia', '#' || c.codigo_externo, 'corrida_id', c.id,
                               'valor_rateado', v_vals[i], 'veiculo', c.veiculo, 'km', c.distancia_km, 'criterio', p_criterio),
            v_uid, false, 'humano', 'fn_corrida_vincular');

    IF c.status = 'concluida' AND p.estagio = 'em_transporte' AND p.origem = 'venda_direta' THEN
      PERFORM public.vd_registrar_entrega(p.id, coalesce(v_exec,'Corrida') || ' · corrida #' || c.codigo_externo,
                                          'Entrega confirmada pela corrida concluída no relatório');
      UPDATE pedidos SET entregue_em = coalesce(c.concluida_em, now()) WHERE id = p.id;
      v_entregues := v_entregues + 1;
    ELSIF c.status = 'concluida' AND p.estagio = 'em_transporte' AND p.canal = 'B2C' AND p.id_externo LIKE 'SHP-%' THEN
      PERFORM public.fn_b2c_declarar_entrega('#' || substr(p.id_externo, 5),
        'Corrida ' || coalesce(v_exec,'') || ' #' || c.codigo_externo || ' concluída', coalesce(c.concluida_em, now()));
      v_entregues := v_entregues + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'classificacao', 'pedido', 'valores', to_jsonb(v_vals), 'entregues', v_entregues);
END $$;

CREATE OR REPLACE FUNCTION public.fn_corrida_desvincular(p_corrida_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); c record; v_n int;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  SELECT * INTO c FROM transportadora_corrida WHERE id = p_corrida_id FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Corrida não encontrada.'; END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
  SELECT v.pedido_id, 'anotacao', 'Corrida #' || c.codigo_externo || ' desvinculada (entrega mantida)',
         jsonb_build_object('corrida_id', c.id, 'valor_rateado', v.valor_rateado), v_uid, false, 'humano', 'fn_corrida_desvincular'
    FROM transportadora_corrida_pedido v WHERE v.corrida_id = c.id;
  DELETE FROM transportadora_corrida_pedido WHERE corrida_id = c.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE transportadora_corrida SET classificacao = 'a_classificar', atualizado_em = now() WHERE id = c.id;
  RETURN jsonb_build_object('ok', true, 'removidos', v_n);
END $$;

CREATE OR REPLACE FUNCTION public.fn_pedido_corrigir_executor(p_pedido_id uuid, p_executor text, p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_de text; v_ref text;
BEGIN
  IF v_uid IS NULL OR NOT public.tem_permissao('tela.logistica', v_uid) THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE='42501'; END IF;
  IF length(btrim(coalesce(p_motivo,''))) < 5 THEN RAISE EXCEPTION 'Motivo obrigatório.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM mesa_sp_executor WHERE codigo = p_executor) THEN RAISE EXCEPTION 'Executor % não existe.', p_executor; END IF;
  IF NOT EXISTS (SELECT 1 FROM pedidos WHERE id = p_pedido_id) THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
  SELECT CASE WHEN e.tipo_evento = 'executor_corrigido' THEN e.metadata->>'para' ELSE e.metadata->>'executor' END,
         CASE WHEN e.tipo_evento = 'executor_corrigido' THEN NULL ELSE e.metadata->>'referencia' END
    INTO v_de, v_ref
    FROM pedido_eventos e WHERE e.pedido_id = p_pedido_id
     AND e.tipo_evento IN ('mesa_despachado','corrida_vinculada','executor_corrigido')
   ORDER BY e.criado_em DESC LIMIT 1;
  IF v_de IS NOT DISTINCT FROM p_executor THEN RAISE EXCEPTION 'Executor já é %.', p_executor; END IF;
  INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, operador_id, automatico, ator_tipo, ator_origem)
  VALUES (p_pedido_id, 'executor_corrigido', 'Executor corrigido: ' || coalesce(v_de,'—') || ' → ' || p_executor || ' · ' || btrim(p_motivo),
          jsonb_build_object('de', v_de, 'para', p_executor, 'referencia_removida', v_ref, 'motivo', btrim(p_motivo)),
          v_uid, false, 'humano', 'fn_pedido_corrigir_executor');
  RETURN jsonb_build_object('ok', true, 'de', v_de, 'para', p_executor);
END $$;

REVOKE ALL ON FUNCTION public.fn_corrida_importar(uuid,text,date,date,jsonb), public.fn_corrida_sugestoes(uuid),
  public.fn_corrida_vincular(uuid,uuid[],text,text,text), public.fn_corrida_desvincular(uuid),
  public.fn_pedido_corrigir_executor(uuid,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_corrida_importar(uuid,text,date,date,jsonb), public.fn_corrida_sugestoes(uuid),
  public.fn_corrida_vincular(uuid,uuid[],text,text,text), public.fn_corrida_desvincular(uuid),
  public.fn_pedido_corrigir_executor(uuid,text,text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_corrida_checar_rateio(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE VIEW public.vw_fato_frete WITH (security_invoker = true) AS
 SELECT 'transp'::text AS fonte, tf.id AS fonte_id, tf.transportadora_id, dv.id AS documento_venda_id,
    COALESCE(dv.canal, tf.canal) AS canal, (tf.data_frete)::date AS data_evento, tf.frete_total AS custo_frete,
    tf.destinatario_uf AS uf_destino, tf.destinatario_cidade AS municipio_destino, tf.rastreio_codigo AS rastreio,
    tf.cte_numero AS documento_ref, NULL::text AS canal_contratacao, NULL::uuid AS pedido_id
   FROM (transp_fretes tf LEFT JOIN documentos_venda dv ON ((dv.ref_pedido_id = tf.pedido_id)))
UNION ALL
 SELECT 'postagem'::text, cl.id, cc.transportadora_id, dv.id, COALESCE(dv.canal, lower(pp.canal), 'b2c'::text),
    cl.data_postagem, cl.valor_servico,
    COALESCE(NULLIF(upper(btrim(cl.uf_destino)), ''::text), fn_uf_por_cep(cl.cep_destino)), cl.municipio_destino,
    cl.etiqueta, cl.numero_documento, cc.rotulo, NULL::uuid
   FROM (((((correios_lancamentos cl
     LEFT JOIN frete_canal_contratacao cc ON ((cc.ativo AND (lower(cc.codigo) = lower(btrim(cl.empresa_frete))))))
     LEFT JOIN shopify_pedidos sp ON ((upper(btrim(sp.tracking_number)) = upper(btrim(cl.etiqueta)))))
     LEFT JOIN documentos_venda dv ON ((dv.ref_shopify_id = sp.shopify_id)))
     LEFT JOIN pedido_rastreamento prr ON ((upper(prr.codigo_rastreio) = upper(btrim(cl.etiqueta)))))
     LEFT JOIN pedidos pp ON ((pp.id = prr.pedido_id)))
UNION ALL
 SELECT 'corrida'::text, c.id, c.transportadora_id, NULL::uuid, COALESCE(lower(pd.canal), 'b2c'::text),
    (COALESCE(c.concluida_em, c.cancelada_em, c.criada_em) AT TIME ZONE 'America/Sao_Paulo')::date,
    COALESCE(v.valor_rateado, c.valor_total), fn_uf_por_cep(c.destino_cep), c.cidade, NULL::text,
    c.codigo_externo, c.veiculo, v.pedido_id
   FROM transportadora_corrida c
     LEFT JOIN transportadora_corrida_pedido v ON v.corrida_id = c.id
     LEFT JOIN pedidos pd ON pd.id = v.pedido_id
  WHERE c.valor_total > 0;

CREATE OR REPLACE VIEW public.vw_pedido_frete_real WITH (security_invoker = true) AS
 WITH m AS (
   SELECT COALESCE(dv.ref_pedido_id, pr.pedido_id, f.pedido_id) AS pedido_id, f.fonte, f.custo_frete,
          (COALESCE(tf.tipo_frete, 'Normal'::text) <> 'Normal'::text) AS evento
     FROM (((vw_fato_frete f
       LEFT JOIN documentos_venda dv ON ((dv.id = f.documento_venda_id)))
       LEFT JOIN pedido_rastreamento pr ON (((f.rastreio IS NOT NULL) AND (upper(pr.codigo_rastreio) = upper(f.rastreio)))))
       LEFT JOIN transp_fretes tf ON (((f.fonte = 'transp'::text) AND (tf.id = f.fonte_id))))
 ), c AS (
   SELECT m.pedido_id, sum(m.custo_frete) AS custo, count(*) AS n_docs, string_agg(DISTINCT m.fonte, ','::text) AS fonte,
          sum(m.custo_frete) FILTER (WHERE (NOT m.evento)) AS custo_normal, sum(m.custo_frete) FILTER (WHERE m.evento) AS custo_eventos
     FROM m WHERE (m.pedido_id IS NOT NULL) GROUP BY m.pedido_id
 )
 SELECT p.id AS pedido_id, p.id_externo, p.canal, p.transportadora_id, p.valor_frete AS frete_cobrado,
    p.estimativa_frete_valor AS frete_estimado, (p.estimativa_frete_json ->> 'origem_cotacao'::text) AS estimativa_origem,
    ((p.estimativa_frete_json IS NOT NULL) AND (NOT (p.estimativa_frete_json ? 'erro'::text)) AND (COALESCE((p.estimativa_frete_json ->> 'transportadora_id'::text), (p.transportadora_id)::text) = (p.transportadora_id)::text)) AS estimativa_comparavel,
    c.custo AS custo_real, c.fonte AS custo_fonte, c.n_docs AS custo_docs, (p.valor_frete - c.custo) AS margem_frete,
    (p.estimativa_frete_valor - c.custo_normal) AS desvio_estimativa, c.custo_normal, c.custo_eventos
   FROM (pedidos p LEFT JOIN c ON ((c.pedido_id = p.id)))
  WHERE (p.estagio <> 'cancelado'::text);

CREATE VIEW public.vw_corrida_custo_km WITH (security_invoker = true) AS
 SELECT c.transportadora_id,
        date_trunc('month', c.criada_em AT TIME ZONE 'America/Sao_Paulo')::date AS mes,
        coalesce(c.veiculo, '—') AS veiculo,
        count(*) AS corridas,
        sum(c.distancia_km) AS km_total,
        sum(c.valor_total) AS custo_total,
        round(sum(c.valor_total) / nullif(sum(c.distancia_km),0), 2) AS custo_km,
        round(avg(c.valor_total), 2) AS custo_medio,
        coalesce(sum((c.componentes->>'priority_fee')::numeric), 0) AS prioridade_paga,
        count(*) FILTER (WHERE coalesce((c.componentes->>'priority_fee')::numeric,0) > 0) AS corridas_com_prioridade
   FROM transportadora_corrida c
  WHERE c.status = 'concluida'
  GROUP BY 1, 2, 3;

CREATE VIEW public.vw_corrida_custo_faixa WITH (security_invoker = true) AS
 WITH b AS (
   SELECT c.transportadora_id, date_trunc('month', c.criada_em AT TIME ZONE 'America/Sao_Paulo')::date AS mes,
          c.id AS corrida_id, c.distancia_km, v.valor_rateado, p.valor_frete, en.cep,
          f.faixa, f.preco
     FROM transportadora_corrida_pedido v
     JOIN transportadora_corrida c ON c.id = v.corrida_id
     JOIN pedidos p ON p.id = v.pedido_id
     CROSS JOIN LATERAL fn_pedido_endereco_cep_numero(p.id) en
     LEFT JOIN LATERAL (
       SELECT t.faixa, t.preco FROM frete_vd_tabela t
        WHERE t.ativo AND t.modalidade = 'frete_fetely' AND en.cep ~ '^\d{8}$' AND en.cep::int BETWEEN t.cep_ini AND t.cep_fim
        ORDER BY t.ordem, t.cep_fim - t.cep_ini LIMIT 1) f ON true
 )
 SELECT transportadora_id, mes, coalesce(faixa, 'Fora da tabela') AS faixa, preco AS preco_tabela,
        count(DISTINCT corrida_id) AS corridas, count(*) AS pedidos,
        round(avg(valor_rateado), 2) AS custo_medio, round(avg(distancia_km), 2) AS km_medio,
        round(avg(valor_frete), 2) AS frete_cobrado_medio,
        round(avg(valor_frete) - avg(valor_rateado), 2) AS diferenca
   FROM b GROUP BY 1, 2, 3, 4;

GRANT SELECT ON public.vw_fato_frete, public.vw_pedido_frete_real, public.vw_corrida_custo_km, public.vw_corrida_custo_faixa TO authenticated;
GRANT ALL ON public.vw_corrida_custo_km, public.vw_corrida_custo_faixa TO service_role;
REVOKE ALL ON public.vw_corrida_custo_km, public.vw_corrida_custo_faixa FROM anon;