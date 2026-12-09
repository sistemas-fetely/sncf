SET LOCAL lock_timeout = '3s';
DO $$
DECLARE d text;
BEGIN
  d:=pg_get_functiondef('public.fn_bi_venda_dia_calcular(text,date)'::regprocedure);
  IF strpos(d,$anc$AND estagio NOT IN ('cancelado','aguardando_pagamento')$anc$)=0 OR strpos(d,$anc$AND p.estagio NOT IN ('cancelado','aguardando_pagamento')$anc$)=0 THEN
    RAISE EXCEPTION 'Âncora do cálculo diário do Radar não encontrada.';
  END IF;
  d:=replace(d,$anc$AND estagio NOT IN ('cancelado','aguardando_pagamento')$anc$,$nov$AND estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR estagio<>'aguardando_pagamento')$nov$);
  d:=replace(d,$anc$AND p.estagio NOT IN ('cancelado','aguardando_pagamento')$anc$,$nov$AND p.estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR p.estagio<>'aguardando_pagamento')$nov$);
  EXECUTE d;

  d:=pg_get_functiondef('public.fn_bi_venda_periodo_calcular(text,date)'::regprocedure);
  IF strpos(d,$anc$AND p.estagio NOT IN ('cancelado','aguardando_pagamento')$anc$)=0 THEN
    RAISE EXCEPTION 'Âncora do cálculo horário do Radar não encontrada.';
  END IF;
  d:=replace(d,$anc$AND p.estagio NOT IN ('cancelado','aguardando_pagamento')$anc$,$nov$AND p.estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR p.estagio<>'aguardando_pagamento')$nov$);
  EXECUTE d;
END; $$;