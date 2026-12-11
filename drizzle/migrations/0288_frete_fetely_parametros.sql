-- FRETE-FETELY-PARAMETROS (10/12/2026, aprovada pelo Flávio): Frete Fetely parametrizado por ANEL
-- (preço ao cliente e custo estimado separados). Plano B do SEDEX inalterado.
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.frete_fetely_anel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text NOT NULL UNIQUE,
  nome text NOT NULL,
  preco_cliente numeric(12,2) NOT NULL CHECK (preco_cliente >= 0),
  custo_estimado numeric(12,2) NOT NULL CHECK (custo_estimado >= 0),
  ordem int NOT NULL DEFAULT 0,
  ativo boolean NOT NULL DEFAULT true,
  observacao text,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid
);
COMMENT ON TABLE public.frete_fetely_anel IS 'Anéis do Frete Fetely: preco_cliente (cobrado na Venda Direta/Site SP) e custo_estimado (rentabilidade sem custo real). Nunca sobrescreve o frete cobrado de pedido Shopify.';
ALTER TABLE public.frete_fetely_anel ENABLE ROW LEVEL SECURITY;
CREATE POLICY frete_fetely_anel_ler ON public.frete_fetely_anel FOR SELECT TO authenticated USING (true);
-- Escrita só pelas RPCs frete_fetely_anel_salvar / frete_fetely_setor_mover (sem policy de escrita).

CREATE OR REPLACE FUNCTION public.fn_frete_fetely_anel_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.atualizado_em := now(); RETURN NEW; END $$;
CREATE TRIGGER trg_frete_fetely_anel_touch BEFORE UPDATE ON public.frete_fetely_anel
  FOR EACH ROW EXECUTE FUNCTION public.fn_frete_fetely_anel_touch();

INSERT INTO public.frete_fetely_anel (codigo, nome, preco_cliente, custo_estimado, ordem, observacao) VALUES
  ('A1', 'Anel 1 · até 10 km', 20, 35, 10, NULL),
  ('A2', 'Anel 2 · 10 a 20 km', 35, 38, 20, NULL),
  ('A3', 'Anel 3 · acima de 20 km', 50, 58, 30, 'custo provisório: 1 corrida Lalamove na amostra');

ALTER TABLE public.frete_vd_tabela ADD COLUMN anel_id uuid REFERENCES public.frete_fetely_anel(id);
CREATE INDEX frete_vd_tabela_anel_idx ON public.frete_vd_tabela (anel_id);
COMMENT ON COLUMN public.frete_vd_tabela.preco IS 'Preço do plano B (correios_sedex). Em frete_fetely é só compatibilidade: a fonte é frete_fetely_anel via anel_id.';

UPDATE public.frete_vd_tabela t SET anel_id = a.id
  FROM public.frete_fetely_anel a
 WHERE t.modalidade = 'frete_fetely'
   AND a.codigo = CASE WHEN t.faixa LIKE 'Anel 1%' THEN 'A1' WHEN t.faixa LIKE 'Anel 2%' THEN 'A2' WHEN t.faixa LIKE 'Anel 3%' THEN 'A3' END;

ALTER TABLE public.frete_vd_tabela ADD CONSTRAINT frete_vd_tabela_fetely_exige_anel
  CHECK (modalidade <> 'frete_fetely' OR anel_id IS NOT NULL);

-- Setor do CEP → anel ativo. Fonte única para cotação, cálculo, custo por faixa e rentabilidade.
CREATE OR REPLACE FUNCTION public.fn_frete_fetely_anel_do_cep(p_cep int)
RETURNS TABLE (tabela_id uuid, faixa text, setor text, anel_id uuid, anel_codigo text, anel_nome text,
               preco_cliente numeric, custo_estimado numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT t.id, a.nome || COALESCE(' · setor ' || substring(t.faixa from 'setor (.*)$'), ''),
         substring(t.faixa from 'setor (.*)$'), a.id, a.codigo, a.nome, a.preco_cliente, a.custo_estimado
    FROM frete_vd_tabela t JOIN frete_fetely_anel a ON a.id = t.anel_id AND a.ativo
   WHERE p_cep IS NOT NULL AND t.ativo AND t.modalidade = 'frete_fetely' AND p_cep BETWEEN t.cep_ini AND t.cep_fim
   ORDER BY t.ordem, (t.cep_fim - t.cep_ini) LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.vd_cotar_frete(p_cep text, p_itens jsonb)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
-- Cotacao FIXA da Venda Direta. correios_sedex: linha da tabela que cobre CEP e peso (plano B, inalterado).
-- frete_fetely (FRETE-FETELY-PARAMETROS 10/12/2026): preco = anel.preco_cliente do setor (anel ativo).
DECLARE v_cep int; v_peso numeric := 0; v_incompleto boolean := false; v_opcoes jsonb := '[]'::jsonb; v_l record; v_a record;
BEGIN
  v_cep := nullif(left(regexp_replace(coalesce(p_cep,''),'\D','','g') || '00000000', 8), '00000000')::int;
  IF length(regexp_replace(coalesce(p_cep,''),'\D','','g')) <> 8 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'CEP deve ter 8 digitos');
  END IF;
  SELECT coalesce(sum(coalesce(sp.peso_g,0) * (x.quantidade)), 0), bool_or(coalesce(sp.peso_g,0) <= 0)
    INTO v_peso, v_incompleto
  FROM jsonb_to_recordset(coalesce(p_itens,'[]'::jsonb)) x(sku text, quantidade numeric)
  LEFT JOIN sncf_produtos sp ON sp.sku = x.sku;

  SELECT * INTO v_l FROM frete_vd_tabela t
   WHERE t.ativo AND t.modalidade = 'correios_sedex' AND v_cep BETWEEN t.cep_ini AND t.cep_fim
     AND (t.peso_max_g IS NULL OR v_peso <= t.peso_max_g)
   ORDER BY t.peso_max_g NULLS LAST, t.ordem LIMIT 1;
  v_opcoes := v_opcoes || jsonb_build_array(jsonb_build_object(
    'modalidade', 'correios_sedex', 'rotulo', 'Correios · SEDEX', 'disponivel', v_l.id IS NOT NULL,
    'preco', v_l.preco, 'faixa', v_l.faixa, 'tabela_id', v_l.id,
    'motivo', CASE WHEN v_l.id IS NULL THEN 'Sem preço cadastrado para este CEP/peso' END));

  SELECT * INTO v_a FROM fn_frete_fetely_anel_do_cep(v_cep);
  v_opcoes := v_opcoes || jsonb_build_array(jsonb_build_object(
    'modalidade', 'frete_fetely', 'rotulo', 'Frete Fetely', 'disponivel', v_a.tabela_id IS NOT NULL,
    'preco', v_a.preco_cliente, 'faixa', v_a.faixa, 'tabela_id', v_a.tabela_id, 'anel_id', v_a.anel_id,
    'motivo', CASE WHEN v_a.tabela_id IS NULL THEN 'CEP fora da zona de entrega Fetely' END));
  RETURN jsonb_build_object('ok', true, 'cep', v_cep, 'peso_total_g', v_peso, 'peso_incompleto', coalesce(v_incompleto,false), 'opcoes', v_opcoes);
END $function$;

CREATE OR REPLACE VIEW public.vw_corrida_custo_faixa WITH (security_invoker = true) AS
 WITH b AS (
   SELECT c.transportadora_id,
          date_trunc('month', (c.criada_em AT TIME ZONE 'America/Sao_Paulo'))::date AS mes,
          c.id AS corrida_id, c.distancia_km, v.valor_rateado, p.valor_frete, en.cep,
          f.anel_nome AS faixa, f.preco_cliente, f.custo_estimado
     FROM transportadora_corrida_pedido v
     JOIN transportadora_corrida c ON c.id = v.corrida_id
     JOIN pedidos p ON p.id = v.pedido_id
     CROSS JOIN LATERAL fn_pedido_endereco_cep_numero(p.id) en(cep, numero)
     LEFT JOIN LATERAL fn_frete_fetely_anel_do_cep(CASE WHEN en.cep ~ '^\d{8}$' THEN en.cep::integer END) f ON true
    WHERE v.finalidade = 'entrega'
 )
 SELECT transportadora_id, mes,
        COALESCE(faixa, 'Fora da tabela') AS faixa,
        preco_cliente::numeric(10,2) AS preco_tabela,
        count(DISTINCT corrida_id) AS corridas,
        count(*) AS pedidos,
        round(avg(valor_rateado), 2) AS custo_medio,
        round(avg(distancia_km), 2) AS km_medio,
        round(avg(valor_frete), 2) AS frete_cobrado_medio,
        round(avg(valor_frete) - avg(valor_rateado), 2) AS diferenca,
        custo_estimado::numeric(12,2) AS custo_estimado_tabela
   FROM b
  GROUP BY transportadora_id, mes, COALESCE(faixa, 'Fora da tabela'), preco_cliente, custo_estimado;

CREATE OR REPLACE FUNCTION public.frete_fetely_anel_salvar(p_id uuid, p_preco_cliente numeric, p_custo_estimado numeric,
  p_ativo boolean, p_observacao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v public.frete_fetely_anel;
BEGIN
  IF NOT public.usuario_tem_acao('acao.frete_fetely_editar', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para editar o Frete Fetely.' USING ERRCODE = '42501'; END IF;
  IF p_preco_cliente IS NULL OR p_preco_cliente < 0 OR p_custo_estimado IS NULL OR p_custo_estimado < 0 THEN
    RAISE EXCEPTION 'Preço ao cliente e custo estimado precisam ser números maiores ou iguais a zero.' USING ERRCODE = '22023'; END IF;
  UPDATE frete_fetely_anel SET preco_cliente = round(p_preco_cliente, 2), custo_estimado = round(p_custo_estimado, 2),
         ativo = coalesce(p_ativo, ativo), observacao = nullif(btrim(coalesce(p_observacao, '')), ''),
         atualizado_por = auth.uid(), atualizado_em = now()
   WHERE id = p_id RETURNING * INTO v;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Anel não encontrado.' USING ERRCODE = 'P0002'; END IF;
  -- compatibilidade: preco das linhas do anel acompanha o preço ao cliente (ninguém lê como fonte).
  UPDATE frete_vd_tabela SET preco = v.preco_cliente WHERE anel_id = v.id AND preco IS DISTINCT FROM v.preco_cliente;
  RETURN to_jsonb(v);
END $$;

CREATE OR REPLACE FUNCTION public.frete_fetely_setor_mover(p_tabela_id uuid, p_anel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_a public.frete_fetely_anel; v_t public.frete_vd_tabela;
BEGIN
  IF NOT public.usuario_tem_acao('acao.frete_fetely_editar', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para editar o Frete Fetely.' USING ERRCODE = '42501'; END IF;
  IF p_anel_id IS NULL THEN RAISE EXCEPTION 'Setor do Frete Fetely precisa de um anel.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_a FROM frete_fetely_anel WHERE id = p_anel_id;
  IF v_a.id IS NULL THEN RAISE EXCEPTION 'Anel não encontrado.' USING ERRCODE = 'P0002'; END IF;
  UPDATE frete_vd_tabela t SET anel_id = v_a.id, preco = v_a.preco_cliente,
         faixa = v_a.nome || COALESCE(' · setor ' || substring(t.faixa from 'setor (.*)$'), ''),
         atualizado_por = auth.uid(), atualizado_em = now()
   WHERE t.id = p_tabela_id AND t.modalidade = 'frete_fetely' RETURNING * INTO v_t;
  IF v_t.id IS NULL THEN RAISE EXCEPTION 'Setor do Frete Fetely não encontrado.' USING ERRCODE = 'P0002'; END IF;
  RETURN to_jsonb(v_t);
END $$;

REVOKE EXECUTE ON FUNCTION public.frete_fetely_anel_salvar(uuid, numeric, numeric, boolean, text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.frete_fetely_setor_mover(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.frete_fetely_anel_salvar(uuid, numeric, numeric, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.frete_fetely_setor_mover(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_frete_fetely_anel_do_cep(int) TO authenticated, service_role;

INSERT INTO public.permissoes_catalogo (slug, tipo, pilar, nome_exibicao, descricao, ordem) VALUES
  ('tela.logistica_frete_fetely', 'tela', 'vendas', 'Logística · Parâmetros · Frete Fetely', 'Ver anéis do Frete Fetely (preço ao cliente e custo estimado) e setores de CEP.', 0),
  ('acao.frete_fetely_editar', 'acao', 'sops', 'Editar Frete Fetely', 'Alterar preço/custo dos anéis e mover setores de CEP entre anéis.', 0)
ON CONFLICT DO NOTHING;
INSERT INTO public.acao_superficie (rota, arquivo, rotulo, dispara, guarda_atual, risco, permissao_id, origem)
SELECT '/logistica?aba=parametros', 'src/components/logistica/ParametrosFreteFetely.tsx', r.rotulo, r.dispara,
       'usuario_tem_acao(acao.frete_fetely_editar)', 'MEDIO', pc.id, 'dev_frete_fetely_parametros'
  FROM (VALUES ('Salvar anel', 'frete_fetely_anel_salvar'), ('Mover setor de anel', 'frete_fetely_setor_mover')) r(rotulo, dispara)
  JOIN public.permissoes_catalogo pc ON pc.slug = 'acao.frete_fetely_editar';

-- fn_vd_calcular: só o ramo frete_fetely muda (cobrado = preco_cliente, custo = custo_estimado do anel).
DO $m$
DECLARE d text := pg_get_functiondef('public.fn_vd_calcular(jsonb,jsonb,jsonb)'::regprocedure);
  o text := $q$SELECT * INTO v_tab FROM frete_vd_tabela WHERE ativo AND modalidade = 'frete_fetely' AND v_cep_dest BETWEEN cep_ini AND cep_fim
      ORDER BY ordem LIMIT 1;
    IF v_tab.id IS NULL THEN RAISE EXCEPTION 'CEP % fora da zona de entrega Fetely.', v_end->>'cep' USING ERRCODE='22023'; END IF;
    v_custo := v_tab.preco; v_fonte := 'tabela';
    v_frete_cobrado := v_tab.preco;
    v_frete_info := jsonb_build_object('faixa', v_tab.faixa, 'tabela_id', v_tab.id$q$;
  n text := $q$-- FRETE-FETELY-PARAMETROS (10/12/2026): preco ao cliente e custo estimado vem do ANEL do setor.
    SELECT * INTO v_tab FROM public.fn_frete_fetely_anel_do_cep(v_cep_dest);
    IF v_tab.tabela_id IS NULL THEN RAISE EXCEPTION 'CEP % fora da zona de entrega Fetely.', v_end->>'cep' USING ERRCODE='22023'; END IF;
    v_custo := v_tab.custo_estimado; v_fonte := 'tabela';
    v_frete_cobrado := v_tab.preco_cliente;
    v_frete_info := jsonb_build_object('faixa', v_tab.faixa, 'tabela_id', v_tab.tabela_id, 'anel_id', v_tab.anel_id, 'anel_codigo', v_tab.anel_codigo$q$;
BEGIN
  IF position(o IN d) = 0 THEN RAISE EXCEPTION 'fn_vd_calcular: trecho frete_fetely não encontrado'; END IF;
  EXECUTE replace(d, o, n);
END $m$;

-- vw_pedido_rentabilidade: Frete Fetely sem custo real usa anel.custo_estimado (fonte estimado_anel).
DO $m$
DECLARE d text := pg_get_viewdef('public.vw_pedido_rentabilidade'::regclass, true); r text[];
BEGIN
  r := ARRAY[
    $q$             LEFT JOIN fr ON fr.pedido_id = p.id
$q$, $q$             LEFT JOIN fr ON fr.pedido_id = p.id
             LEFT JOIN LATERAL ( SELECT a.custo_estimado
                   FROM fn_frete_fetely_anel_do_cep(
                        CASE WHEN corr.n > 0 OR ev.modal = 'FRETE_FETELY'::text
                               OR (p.endereco_entrega -> 'frete'::text) ->> 'servico'::text = 'frete_fetely'::text
                               OR EXISTS (SELECT 1 FROM vd_modo_modal mm WHERE mm.modal_codigo = 'FRETE_FETELY'::text AND mm.modo = lower(btrim(COALESCE(p.endereco_entrega ->> 'modal'::text, ''::text))))
                               OR EXISTS (SELECT 1 FROM b2c_roteamento_regra rr WHERE rr.ativo AND rr.modal_codigo = 'FRETE_FETELY'::text AND lower(btrim(rr.metodo_envio)) = lower(btrim(COALESCE(p.endereco_entrega ->> 'modal'::text, ''::text))))
                             THEN ( SELECT CASE WHEN x.cep ~ '^\d{8}$'::text THEN x.cep::integer END FROM fn_pedido_endereco_cep_numero(p.id) x(cep, numero))
                        END) a) est ON true
$q$,
    $q$THEN mkt.mp_frete
                    ELSE NULL::numeric
                END,
$q$, $q$THEN mkt.mp_frete
                    ELSE NULL::numeric
                END,
                est.custo_estimado,
$q$,
    $q$                    WHEN COALESCE(mkt.mp_frete, 0::numeric) > 0::numeric THEN 'marketplace'::text
$q$, $q$                    WHEN COALESCE(mkt.mp_frete, 0::numeric) > 0::numeric THEN 'marketplace'::text
                    WHEN est.custo_estimado IS NOT NULL THEN 'estimado_anel'::text
$q$];
  FOR i IN 1..array_length(r,1) BY 2 LOOP
    IF position(r[i] IN d) = 0 THEN RAISE EXCEPTION 'vw_pedido_rentabilidade: trecho % não encontrado', (i+1)/2; END IF;
    d := replace(d, r[i], r[i+1]);
  END LOOP;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_pedido_rentabilidade WITH (security_invoker = true) AS ' || d;
END $m$;

DO $v$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.frete_vd_tabela WHERE modalidade = 'frete_fetely' AND anel_id IS NULL;
  IF n > 0 THEN RAISE EXCEPTION 'FRETE-FETELY-PARAMETROS: % setor(es) frete_fetely sem anel', n; END IF;
END $v$;