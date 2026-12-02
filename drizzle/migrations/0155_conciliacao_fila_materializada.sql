SET LOCAL lock_timeout = '3s';

CREATE MATERIALIZED VIEW public.mv_conciliacao_fila AS SELECT * FROM public.vw_conciliacao_fila_todas;
CREATE UNIQUE INDEX mv_conciliacao_fila_linha_id_uq ON public.mv_conciliacao_fila (linha_id);
CREATE INDEX mv_conciliacao_fila_sistema_idx ON public.mv_conciliacao_fila (sistema);
CREATE INDEX mv_conciliacao_fila_regra_idx ON public.mv_conciliacao_fila (regra);
CREATE INDEX mv_conciliacao_fila_cod_idx ON public.mv_conciliacao_fila (cod_cadastro);
COMMENT ON MATERIALIZED VIEW public.mv_conciliacao_fila IS 'Cópia pronta de vw_conciliacao_fila_todas (todas as superfícies). Regra nova nasce só na view; atualizar só por fn_conciliacao_fila_refresh.';
REVOKE ALL ON public.mv_conciliacao_fila FROM anon, public;
GRANT SELECT ON public.mv_conciliacao_fila TO authenticated;
GRANT ALL ON public.mv_conciliacao_fila TO service_role;

CREATE OR REPLACE VIEW public.vw_conciliacao_fila AS
 SELECT f.linha_id, f.cod_cadastro, f.sku, f.nome_comercial, f.colecao, f.grupo, f.fase, f.regra, f.regra_nome, f.sistema, f.onde_resolver, f.rota_resolver, f.consequencia, f.o_que_fazer, f.campo_matriz, f.valor_matriz, f.campo_destino, f.valor_destino, f.bling_codigo, f.xpm_codigo, f.handle, f.qtd_divergencias, f.camada, f.camada_nome, f.camada_ordem
   FROM public.mv_conciliacao_fila f JOIN public.divergencia_regra r ON r.slug = f.regra
  WHERE r.superficie = 'divergencias'::text;

CREATE OR REPLACE VIEW public.vw_conciliacao_pendencia_cadastro AS
 SELECT f.linha_id, f.cod_cadastro, f.sku, f.nome_comercial, f.colecao, f.grupo, f.fase, f.regra, f.regra_nome, f.sistema, f.onde_resolver, f.rota_resolver, f.consequencia, f.o_que_fazer, f.campo_matriz, f.valor_matriz, f.campo_destino, f.valor_destino, f.bling_codigo, f.xpm_codigo, f.handle, f.qtd_divergencias, f.camada, f.camada_nome, f.camada_ordem
   FROM public.mv_conciliacao_fila f JOIN public.divergencia_regra r ON r.slug = f.regra
  WHERE r.superficie = 'pendencia_cadastro'::text;

CREATE OR REPLACE VIEW public.vw_conciliacao_contagem_produto AS
 SELECT cod_cadastro, count(*) AS pendencias, array_agg(DISTINCT sistema ORDER BY sistema) AS sistemas
   FROM public.mv_conciliacao_fila f
  WHERE cod_cadastro IS NOT NULL
  GROUP BY cod_cadastro;

CREATE SEQUENCE public.conciliacao_fila_evento_seq;
REVOKE ALL ON SEQUENCE public.conciliacao_fila_evento_seq FROM anon, authenticated, public;

CREATE TABLE public.conciliacao_fila_refresh (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  atualizado_em timestamptz,
  duracao_ms integer,
  origem text,
  seq_refresh bigint NOT NULL DEFAULT 0
);
GRANT SELECT ON public.conciliacao_fila_refresh TO authenticated;
GRANT ALL ON public.conciliacao_fila_refresh TO service_role;
ALTER TABLE public.conciliacao_fila_refresh ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.conciliacao_fila_refresh FOR SELECT TO authenticated USING (true);
INSERT INTO public.conciliacao_fila_refresh (id, atualizado_em, duracao_ms, origem, seq_refresh) VALUES (true, now(), NULL, 'criacao', 0);

-- Marks the fila stale without locks (sequence is non-transactional), so hot writers never wait on each other.
CREATE OR REPLACE FUNCTION public.fn_conciliacao_fila_marcar()
RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT nextval('public.conciliacao_fila_evento_seq') $$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fila_marcar() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_fila_marcar() TO service_role;

CREATE OR REPLACE FUNCTION public.fn_trg_conciliacao_fila_marcar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM nextval('public.conciliacao_fila_evento_seq'); RETURN NULL; END $$;

CREATE OR REPLACE FUNCTION public.fn_conciliacao_fila_seq_atual()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM public.conciliacao_fila_evento_seq $$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fila_seq_atual() FROM public, anon;

CREATE OR REPLACE FUNCTION public.fn_conciliacao_fila_refresh(p_origem text DEFAULT 'manual', p_esperar boolean DEFAULT false, p_so_se_pendente boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_seq bigint; v_t0 timestamptz; v_ms integer; v_ctrl public.conciliacao_fila_refresh;
BEGIN
  IF p_esperar THEN PERFORM pg_advisory_xact_lock(hashtext('conciliacao_fila_refresh'));
  ELSIF NOT pg_try_advisory_xact_lock(hashtext('conciliacao_fila_refresh')) THEN
    RETURN jsonb_build_object('ok', true, 'status', 'em_andamento');
  END IF;
  v_seq := public.fn_conciliacao_fila_seq_atual();
  SELECT * INTO v_ctrl FROM public.conciliacao_fila_refresh WHERE id;
  IF p_so_se_pendente AND v_seq <= v_ctrl.seq_refresh THEN
    RETURN jsonb_build_object('ok', true, 'status', 'sem_pendencia', 'atualizado_em', v_ctrl.atualizado_em);
  END IF;
  v_t0 := clock_timestamp();
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_conciliacao_fila;
  v_ms := (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::int;
  UPDATE public.conciliacao_fila_refresh SET atualizado_em = clock_timestamp(), duracao_ms = v_ms, origem = left(coalesce(p_origem, 'manual'), 80), seq_refresh = v_seq WHERE id;
  RETURN jsonb_build_object('ok', true, 'status', 'atualizada', 'duracao_ms', v_ms, 'atualizado_em', clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fila_refresh(text, boolean, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_fila_refresh(text, boolean, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_conciliacao_fila_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('atualizado_em', c.atualizado_em, 'duracao_ms', c.duracao_ms, 'origem', c.origem,
    'pendente', public.fn_conciliacao_fila_seq_atual() > c.seq_refresh)
  FROM public.conciliacao_fila_refresh c WHERE c.id $$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_fila_status() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_fila_status() TO authenticated, service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sncf_produtos','produtos','bling_produtos_cache','bling_card_canonico','bling_anuncio','shopify_produtos','shopify_variante_peso','shopify_catalogo_stage','xpm_produtos_cache','produto_loja','cartorio_codigo','divergencia_regra','produto_campo_destino','produto_ficha_nascimento','produto_fase_destino','fop_foto','fop_foto_vinculo','produto_midia','produto_conferencia_fisica','catalogo_planilha_leitura','catalogo_planilha_mudanca','bling_produto_sync_execucao','bling_anuncio_sync_execucao','bling_produto_codigo_troca_log','produto_destino_varredura'] LOOP
    EXECUTE format('CREATE TRIGGER trg_conciliacao_fila_marcar AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_trg_conciliacao_fila_marcar()', t);
  END LOOP;
END $$;