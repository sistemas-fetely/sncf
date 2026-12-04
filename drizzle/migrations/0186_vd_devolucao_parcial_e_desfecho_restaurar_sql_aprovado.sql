SET LOCAL lock_timeout = '3s';

DO $do$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('public.vd_abrir_cancelamento_com_nf(uuid,text,boolean,jsonb,text,text)'::regprocedure);
  v := replace(v, $p$(s->'quantidade')::numeric$p$, $p$(s->>'quantidade')::numeric$p$);
  v := replace(v, '''produto_sao'', v_saiu', '''produto_saiu'', v_saiu');
  EXECUTE v;
END $do$;

DO $do$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('public.vd_concluir_devolucao(uuid,text,text,text)'::regprocedure);
  v := replace(v, 'Sem permissao (acao.vd_devolucao_aprovada).', 'Sem permissao (acao.vd_devolucao_aprovar).');
  EXECUTE v;
END $do$;

DO $do$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('public.fn_devolucao_gerar_haver(uuid)'::regprocedure);
  v := replace(v, 'if d.canal = ''site_sp'' and d.criado_em is not null then', 'if d.canal = ''site_sp'' and d.credito_liberado_em is not null then');
  EXECUTE v;
END $do$;

DO $do$
DECLARE v text;
BEGIN
  v := pg_get_functiondef('public.declarar_cancelamento(uuid,text,text,jsonb,text,text,boolean)'::regprocedure);
  v := replace(v, 'e->''implementado''', 'e->>''implementado''');
  v := replace(v, 'coalesce(p_desenvolvimento,''', 'coalesce(p_desfecho,''');
  v := replace(v, 'public.cancelar_pedido(p_pedido_id真的很,', 'public.cancelar_pedido(p_pedido_id, p_motivo,');
  EXECUTE v;
END $do$;