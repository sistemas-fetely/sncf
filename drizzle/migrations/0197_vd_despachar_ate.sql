-- VD-DESPACHAR-ATE (05/12/2026, aprovado pelo Flavio): data limite para despachar/separar derivada de
-- data_expectativa_cliente - prazo do frete contratado (endereco_entrega.frete.prazo_dias) em dias uteis.
-- Informativo: nao alimenta meta, previsao, vw_pedido_entrega nem calculo de prazo. Nao grava coluna.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_dia_util_sub(p_data date, p_dias integer)
RETURNS date LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE d date := p_data; n int := greatest(coalesce(p_dias,0),0);
BEGIN
  IF d IS NULL THEN RETURN NULL; END IF;
  WHILE n > 0 LOOP
    d := d - 1;
    IF public.fn_eh_dia_util(d) THEN n := n - 1; END IF;
  END LOOP;
  WHILE NOT public.fn_eh_dia_util(d) LOOP d := d - 1; END LOOP;
  RETURN d;
END $$;

-- Calculo puro (entradas explicitas) para teste e previa antes de existir pedido.
CREATE OR REPLACE FUNCTION public.fn_vd_despacho_calc(p_expectativa date, p_modal text, p_prazo_dias integer,
  p_finalizado boolean DEFAULT false, p_hoje date DEFAULT NULL)
RETURNS TABLE(despachar_ate date, despacho_rotulo text, despacho_situacao text, despacho_motivo_sem_data text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_hoje date := coalesce(p_hoje, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
BEGIN
  IF p_expectativa IS NULL THEN RETURN QUERY SELECT NULL::date, NULL::text, NULL::text, NULL::text; RETURN; END IF;
  IF lower(coalesce(p_modal,'')) IN ('retirada','balcao') THEN
    despachar_ate := p_expectativa; despacho_rotulo := 'separar';
  ELSIF p_prazo_dias IS NULL THEN
    RETURN QUERY SELECT NULL::date, 'despachar'::text, NULL::text, 'sem prazo do frete contratado'::text; RETURN;
  ELSE
    despachar_ate := public.fn_dia_util_sub(p_expectativa, p_prazo_dias); despacho_rotulo := 'despachar';
  END IF;
  despacho_situacao := CASE WHEN coalesce(p_finalizado,false) THEN NULL
                            WHEN despachar_ate < v_hoje THEN 'atrasado'
                            WHEN despachar_ate = v_hoje THEN 'hoje' ELSE 'ok' END;
  despacho_motivo_sem_data := NULL;
  RETURN NEXT;
END $$;

-- Fonte unica por pedido (usada nas views, RPC da gaveta e ponte do FOP). Fora do Site SP: tudo nulo.
CREATE OR REPLACE FUNCTION public.fn_vd_despacho_alvo(p_pedido_id uuid)
RETURNS TABLE(despachar_ate date, despacho_rotulo text, despacho_situacao text, despacho_motivo_sem_data text,
  despacho_servico text, despacho_prazo_dias integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE p record; v_modal text; v_prazo int; v_txt text;
BEGIN
  SELECT x.id, x.origem, x.estagio, x.cancelado_em, x.data_expectativa_cliente, x.endereco_entrega INTO p FROM pedidos x WHERE x.id = p_pedido_id;
  IF p.id IS NULL OR p.origem <> 'venda_direta' OR p.data_expectativa_cliente IS NULL THEN
    RETURN QUERY SELECT NULL::date, NULL::text, NULL::text, NULL::text, NULL::text, NULL::int; RETURN; END IF;
  v_modal := coalesce(public.fn_vd_modal_efetivo(p.id), nullif(p.endereco_entrega->>'modal',''), 'entrega');
  v_txt := p.endereco_entrega->'frete'->>'prazo_dias';
  v_prazo := CASE WHEN v_txt ~ '^\s*\d+\s*$' THEN btrim(v_txt)::int END;
  RETURN QUERY SELECT c.despachar_ate, c.despacho_rotulo, c.despacho_situacao, c.despacho_motivo_sem_data,
    nullif(p.endereco_entrega->'frete'->>'servico',''), v_prazo
  FROM public.fn_vd_despacho_calc(p.data_expectativa_cliente, v_modal, v_prazo,
    p.cancelado_em IS NOT NULL OR p.estagio IN ('em_transporte','entregue','cancelado')) c;
END $$;

REVOKE ALL ON FUNCTION public.fn_dia_util_sub(date, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_vd_despacho_calc(date, text, integer, boolean, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_vd_despacho_alvo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_dia_util_sub(date, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_despacho_calc(date, text, integer, boolean, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_vd_despacho_alvo(uuid) TO authenticated, service_role;

-- Testes do calculo (falha a migration se a regra divergir). 25/12/2026 e feriado (sexta).
DO $t$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-09','sedex',1,false,'2026-12-05');
  IF r.despachar_ate <> '2026-12-08' OR r.despacho_situacao <> 'ok' OR r.despacho_rotulo <> 'despachar' THEN RAISE EXCEPTION 'teste SEDEX 1: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-07','sedex',1,false,'2026-12-05'); -- segunda -> sexta
  IF r.despachar_ate <> '2026-12-04' OR r.despacho_situacao <> 'atrasado' THEN RAISE EXCEPTION 'teste SEDEX seg: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-29','pac',5,false,'2026-12-05'); -- atravessa fds + Natal
  IF r.despachar_ate <> '2026-12-21' THEN RAISE EXCEPTION 'teste PAC 5: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-15','retirada',NULL,false,'2026-12-05');
  IF r.despachar_ate <> '2026-12-15' OR r.despacho_rotulo <> 'separar' THEN RAISE EXCEPTION 'teste retirada: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-05','balcao',NULL,false,'2026-12-05');
  IF r.despacho_situacao <> 'hoje' THEN RAISE EXCEPTION 'teste balcao hoje: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-15','frete_fetely',NULL,false,'2026-12-05');
  IF r.despachar_ate IS NOT NULL OR r.despacho_motivo_sem_data <> 'sem prazo do frete contratado' THEN RAISE EXCEPTION 'teste sem frete: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-01','sedex',1,false,'2026-12-05');
  IF r.despacho_situacao <> 'atrasado' THEN RAISE EXCEPTION 'teste atrasado: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-01','sedex',1,true,'2026-12-05');
  IF r.despacho_situacao IS NOT NULL THEN RAISE EXCEPTION 'teste finalizado: %', r; END IF;
  SELECT * INTO r FROM public.fn_vd_despacho_calc('2026-12-08','sedex_hoje',0,false,'2026-12-05');
  IF r.despachar_ate <> '2026-12-08' THEN RAISE EXCEPTION 'teste prazo 0: %', r; END IF;
END $t$;

CREATE FUNCTION pg_temp._subst(p_txt text, p_old text, p_new text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  IF (length(p_txt) - length(replace(p_txt, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'VD-DESPACHAR-ATE: trecho esperado nao encontrado exatamente 1 vez: %', left(p_old, 120);
  END IF;
  RETURN replace(p_txt, p_old, p_new);
END $f$;

DO $do$
DECLARE d text;
  c_cols text := ',
    %1$s.despachar_ate,
    %1$s.despacho_rotulo,
    %1$s.despacho_situacao,
    %1$s.despacho_motivo_sem_data,
    %1$s.despacho_servico,
    %1$s.despacho_prazo_dias';
  c_join text := '
     LEFT JOIN LATERAL public.fn_vd_despacho_alvo(%2$s) %1$s(despachar_ate, despacho_rotulo, despacho_situacao, despacho_motivo_sem_data, despacho_servico, despacho_prazo_dias) ON true';
BEGIN
  -- vw_venda_direta_gestao
  d := rtrim(rtrim(pg_get_viewdef('public.vw_venda_direta_gestao'::regclass, true)), ';');
  d := pg_temp._subst(d, E'    k.data_expectativa_cliente\n   FROM cls k', E'    k.data_expectativa_cliente' || format(c_cols, 'da') || E'\n   FROM cls k');
  d := d || format(c_join, 'da', 'k.id');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_venda_direta_gestao WITH (security_invoker = true) AS ' || d;

  -- vw_mesa_sp_quadro
  d := rtrim(rtrim(pg_get_viewdef('public.vw_mesa_sp_quadro'::regclass, true)), ';');
  d := pg_temp._subst(d, E'    fn_mesa_sp_modal_do_pedido(d.id) AS modal_efetivo\n   FROM derivado d',
        E'    fn_mesa_sp_modal_do_pedido(d.id) AS modal_efetivo' || format(c_cols, 'dsp') || E'\n   FROM derivado d');
  d := d || format(c_join, 'dsp', 'd.id');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_mesa_sp_quadro WITH (security_invoker = true) AS ' || d;

  -- vw_mesa_sp_a_chegar
  d := rtrim(rtrim(pg_get_viewdef('public.vw_mesa_sp_a_chegar'::regclass, true)), ';');
  d := pg_temp._subst(d, E'false) AS com_erro\n', E'false) AS com_erro' || format(c_cols, 'dsp') || E'\n');
  d := pg_temp._subst(d, E'\n  WHERE b.motivo_liberado IS NOT NULL', format(c_join, 'dsp', 'b.id') || E'\n  WHERE b.motivo_liberado IS NOT NULL');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_mesa_sp_a_chegar WITH (security_invoker = true) AS ' || d;

  -- Ponte do FOP: lista e detalhe devolvem despachar_ate e despacho_situacao (campos novos, retrocompativel).
  d := pg_get_functiondef('public.fn_balcao_meus_pedidos'::regproc);
  d := pg_temp._subst(d, $s$'eh_dono', coalesce(v.fop_profile_id = p_fop_profile_id, false))$s$,
        $s$'eh_dono', coalesce(v.fop_profile_id = p_fop_profile_id, false),
           'despachar_ate', g.despachar_ate, 'despacho_situacao', g.despacho_situacao)$s$);
  EXECUTE d;

  d := pg_get_functiondef('public.fn_balcao_pedido_detalhe'::regproc);
  d := pg_temp._subst(d, $s$'instrucao_expedicao', p.instrucao_expedicao, 'observacao_pedido', p.observacao_pedido),$s$,
        $s$'instrucao_expedicao', p.instrucao_expedicao, 'observacao_pedido', p.observacao_pedido,
       'despachar_ate', g.despachar_ate, 'despacho_situacao', g.despacho_situacao),$s$);
  EXECUTE d;

  -- Gaveta: a RPC de definir a data devolve o alvo de despacho para o aviso ao vendedor.
  d := pg_get_functiondef('public.fn_vd_definir_expectativa_cliente'::regproc);
  d := pg_temp._subst(d, $s$  RETURN public.fn_vd_aplicar_expectativa_cliente(v.id, p_data, false, v_uid, 'gaveta');$s$,
        $s$  RETURN public.fn_vd_aplicar_expectativa_cliente(v.id, p_data, false, v_uid, 'gaveta')
    || coalesce((SELECT to_jsonb(da) FROM public.fn_vd_despacho_alvo(v.id) da), '{}'::jsonb);$s$);
  EXECUTE d;
END $do$;

DROP FUNCTION pg_temp._subst(text, text, text);