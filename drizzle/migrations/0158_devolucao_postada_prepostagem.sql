SET LOCAL lock_timeout = '3s';
DO $do$
DECLARE s text := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  a text := 'exists(select 1 from shopify_reembolsos sr where sr.order_id::text=d.shopify_pedido_id::text) refund_feito';
  b text := 'rastreio_reverso is not null and rastreio_status is null and not coalesce(e3_recebida,false)';
BEGIN
  IF position('postada' in s) > 0 THEN RETURN; END IF;
  IF (length(s) - length(replace(s, a, ''))) / length(a) <> 1 OR (length(s) - length(replace(s, b, ''))) / length(b) <> 2 THEN
    RAISE EXCEPTION 'fn_processo_devolucao_devidas mudou; ajuste manual necessário';
  END IF;
  s := replace(s, a, a || E',\n    (f.rastreio_status is not null or d.reversa_status_cod = 3 or d.reversa_status ilike ''postado%'') postada');
  s := replace(s, b, 'rastreio_reverso is not null and not postada and not coalesce(e3_recebida,false)');
  s := replace(s, 'sem postagem (rastreio_status nulo)', 'sem postagem (nem SRO nem pré-postagem Postado)');
  EXECUTE s;
END $do$;