SET LOCAL lock_timeout = '3s';

-- Uma única fronteira temporal, independente da janela Shopify ou do status da devolução.
CREATE OR REPLACE FUNCTION public.fn_pedido_reenvio_em(p_pedido_id text, p_codigo_rastreio text DEFAULT NULL)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT max(d.reenvio_em)
  FROM public.devolucao d
  WHERE d.desfecho = 'reenvio' AND d.reenvio_em IS NOT NULL
    AND (d.pedido_id::text = p_pedido_id OR EXISTS (
      SELECT 1 FROM public.shopify_pedidos sp
      WHERE sp.shopify_id = d.shopify_pedido_id
        AND (sp.wns_pedido_id = p_pedido_id OR sp.tracking_number = p_codigo_rastreio)
    ));
$fn$;
REVOKE ALL ON FUNCTION public.fn_pedido_reenvio_em(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_reenvio_em(text,text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_pedido_rastreio_eh_vigente(p_pedido_id uuid, p_codigo_rastreio text, p_criado_em timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT CASE WHEN desde IS NULL THEN true ELSE coalesce(p_criado_em > desde, false) END
  FROM (SELECT public.fn_pedido_reenvio_em(p_pedido_id::text, p_codigo_rastreio) AS desde) x;
$fn$;
REVOKE ALL ON FUNCTION public.fn_pedido_rastreio_eh_vigente(uuid,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pedido_rastreio_eh_vigente(uuid,text,timestamptz) TO authenticated, service_role;

-- Mantém todas as linhas elegíveis: split/múltiplos volumes não viram um único objeto.
-- Invoker mantém o escopo/RLS de pedido_rastreamento; nenhuma concessão anônima nova.
CREATE OR REPLACE VIEW public.vw_pedido_rastreio_vigente WITH (security_invoker = true) AS
SELECT r.* FROM public.pedido_rastreamento r
WHERE public.fn_pedido_rastreio_eh_vigente(r.pedido_id, r.codigo_rastreio, r.criado_em);
GRANT SELECT ON public.vw_pedido_rastreio_vigente TO authenticated, service_role;
COMMENT ON VIEW public.vw_pedido_rastreio_vigente IS 'Rastreios operacionais: em reenvio apenas criado_em estritamente posterior ao último reenvio_em; tabela original conserva o histórico.';
-- consumer: leitores_operacionais
DO $migration$
DECLARE nome text; definicao text;
BEGIN
  FOREACH nome IN ARRAY ARRAY[
    'fn_rastreio_conciliar_entregue(boolean)', 'fn_b2c_abrir_devolucao_por_rastreio(boolean)',
    'fn_mesa_sp_codigos_aguardando_coleta()', 'fn_mesa_sp_documentos(uuid)',
    'fn_trg_pedido_trava_postagem_agendada()', 'fn_marketplace_acordar_agendados()',
    'fn_b2c_rastreio()', 'fn_b2c_rastreamento()', 'fn_mesa_sp_despachar_por_rastreio(text)'
  ] LOOP
    definicao := pg_get_functiondef(('public.' || nome)::regprocedure);
    definicao := regexp_replace(definicao, '\m(FROM|JOIN)(\s+)(public\.)?pedido_rastreamento\M', '\1\2public.vw_pedido_rastreio_vigente', 'gi');
    EXECUTE definicao;
  END LOOP;
  -- Acompanhamento reverso e documentos de frete continuam históricos por código.
  definicao := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  definicao := replace(definicao, 'from pedido_rastreamento r join pedidos p', 'from public.vw_pedido_rastreio_vigente r join pedidos p');
  EXECUTE definicao;
  definicao := pg_get_functiondef('public.fn_logistica_remessa_detalhe(uuid)'::regprocedure);
  definicao := replace(definicao, 'FROM pedido_rastreamento pr WHERE pr.pedido_id = p_pedido_id', 'FROM public.vw_pedido_rastreio_vigente pr WHERE pr.pedido_id = p_pedido_id');
  EXECUTE definicao;
END $migration$;

-- consumer: gatilhos_operacionais
DO $migration$
DECLARE nome text; definicao text;
BEGIN
  FOREACH nome IN ARRAY ARRAY['fn_trg_rastreio_pedido_entregue()', 'fn_trg_rastreio_pedido_em_transito()', 'fn_trg_rastreio_mesa_despachado()'] LOOP
    definicao := pg_get_functiondef(('public.' || nome)::regprocedure);
    definicao := regexp_replace(definicao, '\mBEGIN\M', E'BEGIN\n  -- Histórico de reenvio recebe eventos, nunca efeitos no pedido.\n  IF NOT public.fn_pedido_rastreio_eh_vigente(NEW.pedido_id, NEW.codigo_rastreio, NEW.criado_em) THEN RETURN NEW; END IF;', 'i');
    EXECUTE definicao;
  END LOOP;
  definicao := pg_get_functiondef('public.fn_trg_shopify_fulfillment_entrega()'::regprocedure);
  definicao := replace(definicao, 'WHERE r.codigo_rastreio = NEW.tracking_number', E'WHERE r.codigo_rastreio = NEW.tracking_number\n     AND public.fn_pedido_rastreio_eh_vigente(r.pedido_id, r.codigo_rastreio, r.criado_em)');
  EXECUTE definicao;
END $migration$;

-- consumer: views_operacionais
DO $migration$
DECLARE nome text; definicao text;
BEGIN
  FOREACH nome IN ARRAY ARRAY['vw_pedido_base', 'vw_pedido_entrega', 'vw_mesa_entrega', 'vw_gestao_pedidos', 'vw_venda_direta_gestao', 'vw_gestao_marketplace', 'vw_fila_marketplace_rastreio_parado'] LOOP
    definicao := pg_get_viewdef(('public.' || nome)::regclass, true);
    definicao := replace(definicao, 'pedido_rastreamento', 'vw_pedido_rastreio_vigente');
    EXECUTE format('CREATE OR REPLACE VIEW public.%I AS %s', nome, definicao);
  END LOOP;
  -- Não perder o vínculo dos custos históricos com o pedido; só o status operacional muda.
  definicao := pg_get_viewdef('public.vw_logistica_remessa'::regclass, true);
  definicao := replace(definicao, 'FROM pedido_rastreamento pr)', 'FROM public.vw_pedido_rastreio_vigente pr)');
  definicao := replace(definicao, E'FROM pedido_rastreamento pr\n', E'FROM public.vw_pedido_rastreio_vigente pr\n');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_logistica_remessa AS ' || definicao;
END $migration$;

-- consumer: shopify_adapter
DO $migration$
DECLARE definicao text;
BEGIN
  definicao := pg_get_viewdef('public.vw_shopify_pedidos_rastreio'::regclass, true);
  definicao := replace(definicao, 'sp.tracking_number,', 'CASE WHEN public.fn_pedido_reenvio_em(sp.wns_pedido_id, sp.tracking_number) IS NULL THEN sp.tracking_number ELSE pr.codigo_rastreio END AS tracking_number,');
  definicao := replace(definicao, 'sp.tracking_company,', 'CASE WHEN public.fn_pedido_reenvio_em(sp.wns_pedido_id, sp.tracking_number) IS NULL OR pr.codigo_rastreio IS NOT NULL THEN sp.tracking_company END AS tracking_company,');
  definicao := replace(definicao, 'sp.tracking_url,', 'CASE WHEN public.fn_pedido_reenvio_em(sp.wns_pedido_id, sp.tracking_number) IS NULL OR pr.codigo_rastreio = sp.tracking_number THEN sp.tracking_url END AS tracking_url,');
  definicao := replace(definicao, 'LEFT JOIN pedido_rastreamento pr ON pr.codigo_rastreio = sp.tracking_number', $join$LEFT JOIN LATERAL (
    SELECT r.* FROM public.vw_pedido_rastreio_vigente r
    WHERE CASE WHEN public.fn_pedido_reenvio_em(sp.wns_pedido_id, sp.tracking_number) IS NULL
      THEN r.codigo_rastreio = sp.tracking_number
      ELSE r.pedido_id::text = sp.wns_pedido_id OR r.codigo_rastreio = sp.tracking_number
        OR EXISTS (SELECT 1 FROM public.devolucao d WHERE d.shopify_pedido_id = sp.shopify_id AND d.pedido_id = r.pedido_id)
      END
    ORDER BY r.criado_em DESC NULLS LAST, r.id DESC LIMIT 1
  ) pr ON true$join$);
  -- PostgreSQL pretty=false conserva parênteses; pretty=true usado acima normalmente não os emite.
  IF definicao NOT LIKE '%vw_pedido_rastreio_vigente%' THEN
    RAISE EXCEPTION 'Formato inesperado da view Shopify: adapte o JOIN antes de migrar';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_shopify_pedidos_rastreio AS ' || definicao;
END $migration$;

-- consumer: loja_b2c_adapter
DO $migration$
DECLARE definicao text;
BEGIN
  definicao := pg_get_viewdef('public.vw_gestao_b2c'::regclass, true);
  definicao := replace(definicao, E'shopify_pedidos sp\n', E'(shopify_pedidos sp LEFT JOIN public.vw_shopify_pedidos_rastreio sr ON sr.shopify_id = sp.shopify_id)\n');
  IF definicao NOT LIKE '%vw_shopify_pedidos_rastreio sr%' THEN RAISE EXCEPTION 'Formato inesperado da Loja B2C'; END IF;
  definicao := replace(replace(replace(definicao, 'sp.tracking_number', 'sr.tracking_number'), 'sp.tracking_company', 'sr.tracking_company'), 'sp.tracking_url', 'sr.tracking_url');
  definicao := replace(definicao, E'FROM shopify_fulfillments ff\n', $ful$FROM shopify_fulfillments ff
    LEFT JOIN shopify_pedidos fs ON fs.shopify_id = ff.order_id
    WHERE public.fn_pedido_reenvio_em(fs.wns_pedido_id, fs.tracking_number) IS NULL
       OR EXISTS (SELECT 1 FROM public.vw_pedido_rastreio_vigente vr WHERE vr.codigo_rastreio = ff.tracking_number)
$ful$);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_b2c AS ' || definicao;
END $migration$;