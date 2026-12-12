SET LOCAL lock_timeout = '3s';

ALTER TABLE public.comissao_regua_desconto
  ADD COLUMN IF NOT EXISTS taxa_fixa_pct numeric;

DO $m$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.comissao_regua_desconto'::regclass
      AND conname = 'comissao_regua_desconto_taxa_fixa_pct_check'
  ) THEN
    ALTER TABLE public.comissao_regua_desconto
      ADD CONSTRAINT comissao_regua_desconto_taxa_fixa_pct_check CHECK (taxa_fixa_pct >= 0);
  END IF;
END $m$;

DO $m$
DECLARE n integer;
BEGIN
  UPDATE public.comissao_regua_desconto
     SET taxa_fixa_pct = 5
   WHERE faixa_de = 15
     AND faixa_ate IS NULL
     AND vigencia_fim IS NULL
     AND vigencia_inicio = DATE '2026-11-01'
     AND ajuste_pp = 3
     AND exige_aprovacao_diretoria = false;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION 'A faixa vigente de 15%% desde 2026-11-01 nao foi encontrada de forma unica (% linhas)', n;
  END IF;
END $m$;

DO $m$
DECLARE
  v text := pg_get_viewdef('public.vw_comissao_candidata'::regclass);
  old_pct text := 'round(GREATEST((rl.percentual - COALESCE(f.ajuste_pp, (0)::numeric)), (0)::numeric), 2)';
  new_pct text := 'round(CASE WHEN f.taxa_fixa_pct IS NOT NULL THEN LEAST(rl.percentual, f.taxa_fixa_pct) ELSE GREATEST((rl.percentual - COALESCE(f.ajuste_pp, (0)::numeric)), (0)::numeric) END, 2)';
  old_com text := 'round(((l.base_linha * GREATEST((rl.percentual - COALESCE(f.ajuste_pp, (0)::numeric)), (0)::numeric)) / 100.0), 2)';
  new_com text := 'round(((l.base_linha * CASE WHEN f.taxa_fixa_pct IS NOT NULL THEN LEAST(rl.percentual, f.taxa_fixa_pct) ELSE GREATEST((rl.percentual - COALESCE(f.ajuste_pp, (0)::numeric)), (0)::numeric) END) / 100.0), 2)';
BEGIN
  IF position('f.taxa_fixa_pct' in v) > 0 THEN RETURN; END IF;
  IF position(E'            g.ajuste_pp,\n            g.exige_aprovacao_diretoria,' in v) = 0
     OR position(E'                    g_1.ajuste_pp,\n                    g_1.exige_aprovacao_diretoria' in v) = 0
     OR position(old_pct in v) = 0 OR position(old_com in v) = 0
     OR position(E'    f.campanha AS desconto_campanha_pct\n   FROM' in v) = 0 THEN
    RAISE EXCEPTION 'vw_comissao_candidata mudou: ancora da taxa fixa nao encontrada';
  END IF;
  v := replace(v, E'            g.ajuste_pp,\n            g.exige_aprovacao_diretoria,', E'            g.ajuste_pp,\n            g.taxa_fixa_pct,\n            g.exige_aprovacao_diretoria,');
  v := replace(v, E'                    g_1.ajuste_pp,\n                    g_1.exige_aprovacao_diretoria', E'                    g_1.ajuste_pp,\n                    g_1.taxa_fixa_pct,\n                    g_1.exige_aprovacao_diretoria');
  v := replace(v, old_pct || ' AS pct_efetivo,', new_pct || ' AS pct_efetivo,');
  v := replace(v, old_com || ' AS comissao_linha,', new_com || ' AS comissao_linha,');
  v := replace(v, E'    f.campanha AS desconto_campanha_pct\n   FROM', E'    f.campanha AS desconto_campanha_pct,\n    f.taxa_fixa_pct\n   FROM');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_candidata AS ' || v;
END $m$;

DO $m$
DECLARE v text := pg_get_viewdef('public.vw_comissao_a_apurar'::regclass);
BEGIN
  IF position('taxa_fixa_pct' in v) > 0 THEN RETURN; END IF;
  IF position(E'    desconto_campanha_pct\n   FROM vw_comissao_candidata c' in v) = 0 THEN
    RAISE EXCEPTION 'vw_comissao_a_apurar mudou: ancora da taxa fixa nao encontrada';
  END IF;
  v := replace(v, E'    desconto_campanha_pct\n   FROM vw_comissao_candidata c', E'    desconto_campanha_pct,\n    taxa_fixa_pct\n   FROM vw_comissao_candidata c');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_a_apurar AS ' || v;
END $m$;

DO $m$
DECLARE
  d text := pg_get_functiondef('public.fn_comissao_estimar'::regproc);
  old_pct text := 'round(greatest(max(r.pct) - coalesce(f.ajuste_pp,0), 0), 2)';
  new_pct text := 'round(CASE WHEN f.taxa_fixa_pct IS NOT NULL THEN least(max(r.pct), f.taxa_fixa_pct) ELSE greatest(max(r.pct) - coalesce(f.ajuste_pp,0), 0) END, 2)';
  old_com text := 'round(sum(r.valor) * (1 - d.desc_pct/100.0) * greatest(max(r.pct) - coalesce(f.ajuste_pp,0),0) / 100.0, 2)';
  new_com text := 'round(sum(r.valor) * (1 - d.desc_pct/100.0) * CASE WHEN f.taxa_fixa_pct IS NOT NULL THEN least(max(r.pct), f.taxa_fixa_pct) ELSE greatest(max(r.pct) - coalesce(f.ajuste_pp,0),0) END / 100.0, 2)';
BEGIN
  IF position('f.taxa_fixa_pct' in d) > 0 THEN RETURN; END IF;
  IF position('SELECT g.ajuste_pp, g.exige_aprovacao_diretoria, g.faixa_de, g.faixa_ate' in d) = 0
     OR position('SELECT g.ajuste_pp, f.faixa_de AS teto' in d) = 0
     OR position('SELECT g2.ajuste_pp FROM comissao_regua_desconto g2' in d) = 0
     OR position(old_pct in d) = 0 OR position(old_com in d) = 0
     OR position('GROUP BY r.linha, f.ajuste_pp, d.desc_pct' in d) = 0
     OR position('round(sum(r.valor * (1 - fm.teto/100.0) * greatest(r.pct - coalesce(fm.ajuste_pp,0),0) / 100.0), 2)' in d) = 0 THEN
    RAISE EXCEPTION 'fn_comissao_estimar mudou: ancora da taxa fixa nao encontrada';
  END IF;
  d := replace(d, 'SELECT g.ajuste_pp, g.exige_aprovacao_diretoria, g.faixa_de, g.faixa_ate', 'SELECT g.ajuste_pp, g.taxa_fixa_pct, g.exige_aprovacao_diretoria, g.faixa_de, g.faixa_ate');
  d := replace(d, 'SELECT g.ajuste_pp, f.faixa_de AS teto', 'SELECT g.ajuste_pp, g.taxa_fixa_pct, f.faixa_de AS teto');
  d := replace(d, 'SELECT g2.ajuste_pp FROM comissao_regua_desconto g2', 'SELECT g2.ajuste_pp, g2.taxa_fixa_pct FROM comissao_regua_desconto g2');
  d := replace(d, '         coalesce(f.ajuste_pp,0) AS ajuste_pp,', '         coalesce(f.ajuste_pp,0) AS ajuste_pp,' || E'\n' || '         f.taxa_fixa_pct,');
  d := replace(d, old_pct, new_pct);
  d := replace(d, old_com, new_com);
  d := replace(d, 'GROUP BY r.linha, f.ajuste_pp, d.desc_pct', 'GROUP BY r.linha, f.ajuste_pp, f.taxa_fixa_pct, d.desc_pct');
  d := replace(d, 'round(sum(r.valor * (1 - fm.teto/100.0) * greatest(r.pct - coalesce(fm.ajuste_pp,0),0) / 100.0), 2)', 'round(sum(r.valor * (1 - fm.teto/100.0) * CASE WHEN fm.taxa_fixa_pct IS NOT NULL THEN least(r.pct, fm.taxa_fixa_pct) ELSE greatest(r.pct - coalesce(fm.ajuste_pp,0),0) END / 100.0), 2)');
  d := replace(d, '''faixa'', (SELECT jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp,', '''faixa'', (SELECT jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp, ''taxa_fixa_pct'', taxa_fixa_pct,');
  d := replace(d, '''ajuste_pp'', ajuste_pp, ''pct_efetivo'', pct_efetivo, ''comissao'', comissao)', '''ajuste_pp'', ajuste_pp, ''taxa_fixa_pct'', taxa_fixa_pct, ''pct_efetivo'', pct_efetivo, ''comissao'', comissao)');
  IF position('taxa_fixa_pct' in d) = 0 THEN RAISE EXCEPTION 'fn_comissao_estimar: patch nao aplicado'; END IF;
  EXECUTE d;
END $m$;

DO $m$
DECLARE d text := pg_get_functiondef('public.fn_comissao_apurar_nf'::regproc);
BEGIN
  IF position('''taxa_fixa_pct'', taxa_fixa_pct' in d) > 0 THEN RETURN; END IF;
  IF position('jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp)' in d) = 0 THEN
    RAISE EXCEPTION 'fn_comissao_apurar_nf mudou: snapshot da regua nao encontrado';
  END IF;
  d := replace(d, 'jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp)', 'jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp, ''taxa_fixa_pct'', taxa_fixa_pct)');
  EXECUTE d;
END $m$;

DO $m$
DECLARE d text := pg_get_functiondef('public.fn_portal_painel'::regproc);
BEGIN
  IF position('''taxa_fixa_pct'', taxa_fixa_pct' in d) > 0 THEN RETURN; END IF;
  IF position('''base'', p.base_total, ''desconto_pct'', p.desconto_pct, ''ajuste_pp'', p.ajuste_pp,' in d) = 0
     OR position('jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp)' in d) = 0 THEN
    RAISE EXCEPTION 'fn_portal_painel mudou: ancora da taxa fixa nao encontrada';
  END IF;
  d := replace(d, '''base'', p.base_total, ''desconto_pct'', p.desconto_pct, ''ajuste_pp'', p.ajuste_pp,', '''base'', p.base_total, ''desconto_pct'', p.desconto_pct, ''ajuste_pp'', p.ajuste_pp, ''taxa_fixa_pct'', p.taxa_fixa_pct,');
  d := replace(d, 'jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp)', 'jsonb_build_object(''de'', faixa_de, ''ate'', faixa_ate, ''ajuste_pp'', ajuste_pp, ''taxa_fixa_pct'', taxa_fixa_pct)');
  EXECUTE d;
END $m$;

DO $m$
DECLARE
  v text := pg_get_viewdef('public.vw_comissao_posicao'::regclass);
  rf text := E'     LEFT JOIN LATERAL ( SELECT (r.value ->> ''taxa_fixa_pct''::text)::numeric AS taxa_fixa_pct\n           FROM jsonb_array_elements(COALESCE((a.snapshot_regras -> ''regua''::text), ''[]''::jsonb)) r(value)\n          WHERE (GREATEST((a.desconto_pct - a.desconto_campanha_pct), (0)::numeric) <= (COALESCE(((r.value ->> ''ate''::text))::numeric, ''Infinity''::numeric) + COALESCE(((a.snapshot_regras #>> ''{parametros,fronteira_tolerancia_pp}''::text[]))::numeric, (0)::numeric)))\n          ORDER BY ((r.value ->> ''de''::text))::numeric\n         LIMIT 1) rf ON (true)';
BEGIN
  IF position('rf.taxa_fixa_pct' in v) > 0 THEN RETURN; END IF;
  IF position(E'    a.desconto_campanha_pct\n   FROM' in v) = 0 OR position('tt ON (true));' in v) = 0 THEN
    RAISE EXCEPTION 'vw_comissao_posicao mudou: ancora da taxa fixa nao encontrada';
  END IF;
  v := replace(v, E'    a.desconto_campanha_pct\n   FROM', E'    a.desconto_campanha_pct,\n    rf.taxa_fixa_pct\n   FROM');
  v := replace(v, 'tt ON (true));', 'tt ON (true))' || E'\n' || rf || ';');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_posicao AS ' || v;
END $m$;

DO $m$
DECLARE
  v text := pg_get_viewdef('public.vw_comissao_validacao'::regclass);
  rf text := E'     LEFT JOIN LATERAL ( SELECT (r.value ->> ''taxa_fixa_pct''::text)::numeric AS taxa_fixa_pct\n           FROM jsonb_array_elements(COALESCE((a.snapshot_regras -> ''regua''::text), ''[]''::jsonb)) r(value)\n          WHERE (GREATEST((a.desconto_pct - a.desconto_campanha_pct), (0)::numeric) <= (COALESCE(((r.value ->> ''ate''::text))::numeric, ''Infinity''::numeric) + COALESCE(((a.snapshot_regras #>> ''{parametros,fronteira_tolerancia_pp}''::text[]))::numeric, (0)::numeric)))\n          ORDER BY ((r.value ->> ''de''::text))::numeric\n         LIMIT 1) rf ON (true)';
BEGIN
  IF position('rf.taxa_fixa_pct' in v) > 0 THEN RETURN; END IF;
  IF position(E'    a.criado_em AS apurada_em\n   FROM' in v) = 0
     OR position(E'     LEFT JOIN parceiros_comerciais pc ON ((pc.id = COALESCE(n.parceiro_id, p.parceiro_id))))\n  WHERE' in v) = 0 THEN
    RAISE EXCEPTION 'vw_comissao_validacao mudou: ancora da taxa fixa nao encontrada';
  END IF;
  v := replace(v, E'    a.criado_em AS apurada_em\n   FROM', E'    a.criado_em AS apurada_em,\n    rf.taxa_fixa_pct\n   FROM');
  v := replace(v, E'     LEFT JOIN parceiros_comerciais pc ON ((pc.id = COALESCE(n.parceiro_id, p.parceiro_id))))\n  WHERE', E'     LEFT JOIN parceiros_comerciais pc ON ((pc.id = COALESCE(n.parceiro_id, p.parceiro_id))))\n' || rf || E'\n  WHERE');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_validacao AS ' || v;
END $m$;
