-- PERF-B2C-ORDEM-JOINS (11/12/2026): vw_gestao_b2c — joins de rastreio vão para o fim da cadeia
-- para o planner usar hash nos joins de fn_b2c_faturado_vs_recebido e x. Mesmo resultado.
DO $m$
DECLARE v text := pg_get_viewdef('public.vw_gestao_b2c'::regclass);
  sr text := E'\n             LEFT JOIN vw_shopify_pedidos_rastreio sr ON ((sr.shopify_id = sp.shopify_id)))';
  rr text := E'\n             LEFT JOIN fn_b2c_rastreamento() r(codigo_rastreio, status_atual, entregue, data_ultima_atualizacao, previsao_entrega) ON ((r.codigo_rastreio = sr.tracking_number)))';
  re text := E'\n             LEFT JOIN fn_b2c_rastreio() re(codigo_rastreio, estado_canonico, entregue_fonte, entregue_confirmado_em, data_ultima_atualizacao) ON ((re.codigo_rastreio = sr.tracking_number)))';
  fim text := E'\n             LEFT JOIN nfp ON ((nfp.sid = sp.shopify_id)))';
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  IF md5(v) = '66f21676d231eb51fd7cb60d44c6fdb2' THEN RETURN; END IF;
  IF md5(v) <> 'df24977118084a1ca22e64b1b20f0446' THEN RAISE EXCEPTION 'vw_gestao_b2c mudou desde o diagnostico (md5 %)', md5(v); END IF;
  IF position(sr in v) = 0 OR position(rr in v) = 0 OR position(re in v) = 0 OR position(fim in v) = 0 THEN RAISE EXCEPTION 'vw_gestao_b2c: ancora nao encontrada'; END IF;
  v := replace(replace(replace(v, sr, ''), rr, ''), re, '');
  v := replace(v, fim, fim || sr || rr || re);
  IF md5(v) <> '66f21676d231eb51fd7cb60d44c6fdb2' THEN RAISE EXCEPTION 'vw_gestao_b2c: patch divergente (md5 %)', md5(v); END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_b2c WITH (security_invoker = true) AS' || v;
END $m$;