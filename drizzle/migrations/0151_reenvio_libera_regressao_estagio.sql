SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE v text; v_up text := 'UPDATE pedidos SET nf_numero=n.numero,'; v_ev text := '''comissao_repontada'',v_com,';
BEGIN
  v := pg_get_functiondef('public.fn_devolucao_reenvio_substituir'::regproc);
  IF position('fetely.permite_regressao' in v) > 0 THEN RAISE EXCEPTION 'Regra já aplicada'; END IF;
  IF (length(v) - length(replace(v, v_up, ''))) / length(v_up) <> 1 THEN RAISE EXCEPTION 'Ponto do UPDATE em pedidos mudou'; END IF;
  IF (length(v) - length(replace(v, v_ev, ''))) / length(v_ev) <> 1 THEN RAISE EXCEPTION 'Ponto do evento mudou'; END IF;
  v := regexp_replace(v, '(UPDATE pedidos SET nf_numero=n\.numero,[^;]*;)',
    'PERFORM set_config(''fetely.permite_regressao'',''on'',true); \1 PERFORM set_config(''fetely.permite_regressao'',''off'',true);');
  v := replace(v, v_ev, v_ev || '''regressao_liberada'',format(''Regressão de estágio liberada pelo reenvio da devolução %s'',d.numero),');
  EXECUTE v;
END $mig$;