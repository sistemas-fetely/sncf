-- Run against the database (read-only). VD-EDITAR-ATE-SEPARACAO etapa 1: the edit window of a Venda Direta order
-- (fn_vd_janela_decidir, used by fn_vd_permissoes_edicao) and the D1 lock (paid order cannot change its total).
DO $test$
DECLARE r jsonb;
  base jsonb := '{"id_externo":"VD-T","estagio":"aguardando_pagamento","regra":"pix_safra","pago":false}';
BEGIN
  -- aguardando: tudo liberado, inclusive meio de pagamento
  r := public.fn_vd_janela_decidir(base);
  IF NOT (r->>'janela_aberta')::boolean OR r->>'situacao_pagamento' <> 'aguardando'
     OR NOT (r->'campos'->'meio_pagamento'->>'pode')::boolean OR NOT (r->'campos'->'itens'->>'pode')::boolean THEN
    RAISE EXCEPTION 'aguardando deveria liberar tudo: %', r; END IF;

  -- pago (pre_faturamento, ja no Bling sem NF): janela aberta, itens com total_igual, meio travado
  r := public.fn_vd_janela_decidir(base || '{"estagio":"pre_faturamento","pago":true}');
  IF NOT (r->>'janela_aberta')::boolean OR r->>'situacao_pagamento' <> 'pago'
     OR (r->'campos'->'meio_pagamento'->>'pode')::boolean OR r->'campos'->'itens'->>'regra_valor' <> 'total_igual'
     OR NOT (r->'campos'->'itens'->>'pode')::boolean THEN
    RAISE EXCEPTION 'pago deveria abrir itens (total_igual) e travar o meio: %', r; END IF;

  -- bonificacao / socio: sem_cobranca, itens livres, meio travado
  r := public.fn_vd_janela_decidir(base || '{"estagio":"pre_faturamento","regra":"bonificacao"}');
  IF r->>'situacao_pagamento' <> 'sem_cobranca' OR NOT (r->'campos'->'itens'->>'pode')::boolean
     OR r->'campos'->'itens'->>'regra_valor' IS NOT NULL OR (r->'campos'->'meio_pagamento'->>'pode')::boolean THEN
    RAISE EXCEPTION 'bonificacao deveria ser sem_cobranca com itens livres: %', r; END IF;
  IF public.fn_vd_janela_decidir(base || '{"regra":"conta_corrente_socio"}')->>'situacao_pagamento' <> 'sem_cobranca' THEN
    RAISE EXCEPTION 'socio deveria ser sem_cobranca'; END IF;

  -- fatos que fecham a janela
  IF (public.fn_vd_janela_decidir(base || '{"nf":true}')->>'janela_aberta')::boolean THEN RAISE EXCEPTION 'NF deveria fechar'; END IF;
  r := public.fn_vd_janela_decidir(base || '{"estagio":"em_separacao","regra":"bonificacao","xpm":true}');
  IF (r->>'janela_aberta')::boolean OR r->>'motivo_bloqueio' <> 'Pedido já foi para a XPM.'
     OR (r->'campos'->'cd'->>'pode')::boolean THEN RAISE EXCEPTION 'XPM deveria fechar: %', r; END IF;
  r := public.fn_vd_janela_decidir(base || '{"estagio":"pre_faturamento","pago":true,"separacao_iniciada":true}');
  IF (r->>'janela_aberta')::boolean OR r->>'motivo_bloqueio' <> 'Separação já iniciada na Mesa SP.' THEN RAISE EXCEPTION 'separacao deveria fechar: %', r; END IF;
  IF (public.fn_vd_janela_decidir(base || '{"cancelado":true}')->>'janela_aberta')::boolean THEN RAISE EXCEPTION 'cancelado deveria fechar'; END IF;
  IF (public.fn_vd_janela_decidir(base || '{"devolucao_ativa":true}')->>'janela_aberta')::boolean THEN RAISE EXCEPTION 'reembolso deveria fechar'; END IF;

  -- D1: pago com total igual passa; total diferente recusa; aguardando e sem cobranca mudam o total
  PERFORM public.fn_vd_edicao_exigir_total('pago', 100, 100);
  PERFORM public.fn_vd_edicao_exigir_total('aguardando', 100, 120);
  PERFORM public.fn_vd_edicao_exigir_total('sem_cobranca', 100, 80);
  BEGIN
    PERFORM public.fn_vd_edicao_exigir_total('pago', 100, 120);
    RAISE EXCEPTION 'D1 nao recusou pedido pago com total novo';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
END
$test$;
