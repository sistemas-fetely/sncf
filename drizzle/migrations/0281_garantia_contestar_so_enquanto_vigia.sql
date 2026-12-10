SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE d text; a text;
BEGIN
  d := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  a := 'g.criado_em::date, g.variacao=''nao_recebeu'' and g.contestacao_protocolo is null)';
  IF strpos(d, a) = 0 THEN RAISE EXCEPTION 'âncora contestar não encontrada'; END IF;
  d := replace(d, a, 'g.criado_em::date, g.variacao=''nao_recebeu'' and g.status=''aberto'' and g.contestacao_protocolo is null)');
  EXECUTE d;
END $do$;