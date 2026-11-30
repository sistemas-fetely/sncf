SET LOCAL lock_timeout = '3s';

DO $migration$
DECLARE d text;
BEGIN
 d := pg_get_viewdef('public.vw_comissao_extrato_ciclo'::regclass, true);
 IF position('cpr.pago_em,' IN d)=0 THEN RAISE EXCEPTION 'Definição inesperada do ciclo de comissão'; END IF;
 d := replace(d, 'cpr.pago_em,', $expr$CASE WHEN cpr.status IN ('conciliado','pago') THEN
 COALESCE(
   (SELECT max(coalesce(pi.data_pagamento, m.pg_em, m.data_transacao))
    FROM public.pagamento_alocacao pa
    JOIN public.movimentacoes_bancarias m ON m.id=pa.movimentacao_bancaria_id
    LEFT JOIN public.extrato_pagamento_item pi ON pi.movimentacao_id=m.id AND pi.paga
    WHERE pa.conta_pagar_receber_id=cpr.id AND pa.valor>0 AND m.tipo='debito'),
   (SELECT max(coalesce(pi.data_pagamento, m.pg_em, m.data_transacao))
    FROM public.movimentacoes_bancarias m
    LEFT JOIN public.extrato_pagamento_item pi ON pi.movimentacao_id=m.id AND pi.paga
    WHERE (m.id=cpr.movimentacao_bancaria_id OR m.conta_pagar_id=cpr.id) AND m.tipo='debito' AND m.conciliado),
   cpr.data_pagamento
 )::timestamp AT TIME ZONE 'America/Sao_Paulo'
 ELSE NULL END AS pago_em,$expr$);
 -- A baixa manual é apenas fallback; a data bancária tem prioridade.
 d := replace(d, 'ELSE NULL END AS pago_em,', 'ELSE cpr.pago_em END AS pago_em,');
 d := replace(d, 'cpr.data_pagamento', 'coalesce(cpr.data_pagamento, (cpr.pago_em AT TIME ZONE ''America/Sao_Paulo'')::date)');
 d := replace(d, 'cpr.status = ''pago''::text', 'cpr.status IN (''conciliado'',''pago'')');
 EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_extrato_ciclo AS '||d;

 d := pg_get_viewdef('public.vw_comissao_fila'::regclass, true);
 IF position('c.cpr_status IS DISTINCT FROM ''pago''::text' IN d)=0 THEN RAISE EXCEPTION 'Definição inesperada da fila de comissão'; END IF;
 d := replace(d, 'c.cpr_status IS DISTINCT FROM ''pago''::text', 'coalesce(c.cpr_status,'''') NOT IN (''conciliado'',''pago'')');
 EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_fila WITH (security_invoker=true) AS '||d;

 d := pg_get_viewdef('public.vw_comissao_extrato_anterior_aberto'::regclass,true);
 IF position('COALESCE(cpr.status, ''''::text) <> ''pago''::text' IN d)=0 THEN RAISE EXCEPTION 'Definição inesperada dos extratos anteriores'; END IF;
 d := replace(d, 'COALESCE(cpr.status, ''''::text) <> ''pago''::text', 'coalesce(cpr.status,'''') NOT IN (''conciliado'',''pago'')');
 EXECUTE 'CREATE OR REPLACE VIEW public.vw_comissao_extrato_anterior_aberto AS '||d;

 -- Leitura autenticada do portal: mesma sessão, mesma estrutura e fonte canônica de pagamento.
 d := pg_get_functiondef('public.fn_portal_extratos(text)'::regprocedure);
 IF position('''pago'', cpr.status = ''pago'', ''pago_em'', cpr.pago_em' IN d)=0 THEN RAISE EXCEPTION 'Definição inesperada da leitura do portal'; END IF;
 d := replace(d, '''pago'', cpr.status = ''pago'', ''pago_em'', cpr.pago_em', '''pago'', ciclo.etapa = ''6_pago'', ''pago_em'', ciclo.pago_em');
 d := replace(d, 'FROM comissao_extrato e LEFT JOIN contas_pagar_receber cpr ON cpr.id = e.cpr_id', 'FROM comissao_extrato e LEFT JOIN public.vw_comissao_extrato_ciclo ciclo ON ciclo.extrato_id = e.id');
 EXECUTE d;
END;
$migration$;

CREATE OR REPLACE VIEW public.vw_fila_comissao_representante WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE fase_ordem=2 AND dias_atraso>0 AND coalesce(cpr_status,'') NOT IN ('conciliado','pago');
CREATE OR REPLACE VIEW public.vw_fila_comissao_adm WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE fase_ordem=4 AND coalesce(cpr_status,'') NOT IN ('conciliado','pago');
CREATE OR REPLACE VIEW public.vw_fila_comissao_financeiro WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE (fase_ordem IN (1,3) OR (fase_ordem=6 AND dias_atraso>0)) AND coalesce(cpr_status,'') NOT IN ('conciliado','pago');