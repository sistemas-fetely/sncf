SET LOCAL lock_timeout = '3s';
DO $$
DECLARE d text;
BEGIN
  d:=pg_get_functiondef('public.fn_bi_venda_dia_calcular(text,date)'::regprocedure);
  IF strpos(d,$anc$FROM public.pedidos p
      WHERE p.canal='B2C'$anc$)=0 OR strpos(d,$anc$coalesce(p.forma_solicitada,'')<>'sem_pagamento'$anc$)=0 THEN
    RAISE EXCEPTION 'Âncoras do cálculo diário por natureza não encontradas.';
  END IF;
  d:=replace(d,$anc$FROM public.pedidos p
      WHERE p.canal='B2C'$anc$,$nov$FROM public.pedidos p
      JOIN public.naturezas_operacao n ON n.id=p.natureza_operacao_id AND n.entra_receita
      WHERE p.canal='B2C'$nov$);
  d:=replace(d,$anc$ AND coalesce(p.forma_solicitada,'')<>'sem_pagamento'$anc$,'');
  d:=replace(d,$anc$
        AND (c.fonte<>'pedidos_vd' OR coalesce(forma_solicitada,'')<>'sem_pagamento')$anc$,'');
  d:=replace(d,$anc$estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR estagio<>'aguardando_pagamento')$anc$,$nov$estagio NOT IN ('cancelado','aguardando_pagamento')$nov$);
  d:=replace(d,$anc$p.estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR p.estagio<>'aguardando_pagamento')$anc$,$nov$p.estagio NOT IN ('cancelado','aguardando_pagamento')$nov$);
  IF strpos(d,'sem_pagamento')>0 THEN RAISE EXCEPTION 'Ainda há filtro por forma de pagamento no cálculo diário.'; END IF;
  EXECUTE d;

  d:=pg_get_functiondef('public.fn_bi_venda_periodo_calcular(text,date)'::regprocedure);
  IF strpos(d,$anc$FROM public.pedidos p
      WHERE p.canal='B2C'$anc$)=0 OR strpos(d,$anc$coalesce(p.forma_solicitada,'')<>'sem_pagamento'$anc$)=0 THEN
    RAISE EXCEPTION 'Âncoras do cálculo horário por natureza não encontradas.';
  END IF;
  d:=replace(d,$anc$FROM public.pedidos p
      WHERE p.canal='B2C'$anc$,$nov$FROM public.pedidos p
      JOIN public.naturezas_operacao n ON n.id=p.natureza_operacao_id AND n.entra_receita
      WHERE p.canal='B2C'$nov$);
  d:=replace(d,$anc$ AND coalesce(p.forma_solicitada,'')<>'sem_pagamento'$anc$,'');
  d:=replace(d,$anc$p.estagio<>'cancelado' AND (c.fonte='pedidos_marketplace' OR p.estagio<>'aguardando_pagamento')$anc$,$nov$p.estagio NOT IN ('cancelado','aguardando_pagamento')$nov$);
  IF strpos(d,'sem_pagamento')>0 THEN RAISE EXCEPTION 'Ainda há filtro por forma de pagamento no cálculo horário.'; END IF;
  EXECUTE d;
END; $$;