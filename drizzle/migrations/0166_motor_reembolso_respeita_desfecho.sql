SET LOCAL lock_timeout = '3s';
DO $$
DECLARE d text; v_old text := '(nao_entregue or (coalesce(e4_conferida,false) and desfecho=''reembolso''))';
  v_new text := '((nao_entregue and desfecho in (''nenhum'',''reembolso'')) or (coalesce(e4_conferida,false) and desfecho=''reembolso''))';
  n int;
BEGIN
  d := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  n := (length(d) - length(replace(d, v_old, ''))) / length(v_old);
  IF n <> 2 THEN RAISE EXCEPTION 'trecho esperado 2 vezes, achou %', n; END IF;
  EXECUTE replace(d, v_old, v_new);
END $$;
UPDATE public.processo_regra
   SET valor_texto = coalesce(valor_texto,'') || ' Exceção: se a devolução tiver outro desfecho registrado (ex.: reenvio), vale o desfecho escolhido — decisão Flávio 02/12/2026.',
       updated_at = now()
 WHERE codigo = 'DEV-REG-NAO-ENTREGUE' AND coalesce(valor_texto,'') NOT LIKE '%decisão Flávio 02/12/2026%';