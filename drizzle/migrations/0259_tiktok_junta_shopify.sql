SET LOCAL lock_timeout = '3s';

-- TIKTOK-JUNTA-SHOPIFY (08/12/2026, mapa-pedidos-marketplace-v1): TikTok Shop chega pelo Bling (TIK,
-- esteira unica) e pela Shopify (so espelho). Regra num lugar: fn_shopify_espelho_tiktok.
CREATE OR REPLACE FUNCTION public.fn_shopify_pedido_tiktok_order_id(p_tags text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT (regexp_match(coalesce(p_tags,''), 'TikTokOrderID:\s*(\d+)', 'i'))[1]
$$;

CREATE OR REPLACE FUNCTION public.fn_shopify_pedido_eh_tiktok(p_payment_method_raw text, p_tags text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT lower(btrim(coalesce(p_payment_method_raw,''))) = 'tiktok_shop' OR coalesce(p_tags,'') ~* 'TikTokOrderID:'
$$;

-- Espelho = pedido Shopify do TikTok sem SHP vivo. SHP vivo ja existente (SHP-1964) segue o caminho dele.
CREATE OR REPLACE FUNCTION public.fn_shopify_espelho_tiktok(p_shopify_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.shopify_pedidos sp
     WHERE sp.shopify_id = p_shopify_id
       AND public.fn_shopify_pedido_eh_tiktok(sp.payment_method_raw, sp.tags)
       AND NOT EXISTS (SELECT 1 FROM public.pedidos p
                        WHERE p.id_externo = 'SHP-' || replace(sp.order_name,'#','') AND p.cancelado_em IS NULL))
$$;
REVOKE EXECUTE ON FUNCTION public.fn_shopify_espelho_tiktok(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_shopify_espelho_tiktok(text) TO authenticated, service_role;

-- Leitura minima (sem dado pessoal) do espelho, para a tela de marketplace que nao le shopify_pedidos.
CREATE OR REPLACE VIEW public.vw_shopify_tiktok_espelho AS
SELECT sp.shopify_id, sp.order_name, public.fn_shopify_pedido_tiktok_order_id(sp.tags) AS tiktok_order_id,
       sp.financial_status, sp.cancelled_at, sp.created_at_shopify
  FROM public.shopify_pedidos sp
 WHERE public.fn_shopify_pedido_eh_tiktok(sp.payment_method_raw, sp.tags);
REVOKE ALL ON public.vw_shopify_tiktok_espelho FROM public, anon;
GRANT SELECT ON public.vw_shopify_tiktok_espelho TO authenticated, service_role;

-- Alerta: integracao TikTok->Bling caiu (pago, vivo, >30 min, sem TIK e sem SHP vivo).
CREATE OR REPLACE VIEW public.vw_marketplace_tiktok_sem_bling WITH (security_invoker = true) AS
SELECT tk.shopify_id, tk.order_name, tk.tiktok_order_id, tk.created_at_shopify,
       format('Pedido TikTok %s na Shopify sem pedido no Bling — confira a integração do TikTok no Bling', tk.order_name) AS alerta
  FROM public.vw_shopify_tiktok_espelho tk
 WHERE tk.financial_status = 'paid' AND tk.cancelled_at IS NULL
   AND tk.created_at_shopify < now() - interval '30 minutes'
   AND NOT EXISTS (SELECT 1 FROM public.bling_pedido_fila_mkt f
                    WHERE f.numero_loja = tk.tiktok_order_id AND f.pedido_id IS NOT NULL)
   AND public.fn_shopify_espelho_tiktok(tk.shopify_id);
REVOKE ALL ON public.vw_marketplace_tiktok_sem_bling FROM public, anon;
GRANT SELECT ON public.vw_marketplace_tiktok_sem_bling TO authenticated, service_role;

-- Guardas nos pontos de nascimento: remenda a definicao viva, falhando alto se o trecho nao for encontrado.
DO $do$
DECLARE
  g text := E'  -- TIKTOK-JUNTA-SHOPIFY (08/12/2026): pedido Shopify do TikTok e so ESPELHO; a esteira e o TIK do Bling.\n';
  r record; d text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.fn_nascer_pedido_b2c',
     E'  IF v_existente IS NOT NULL THEN RETURN jsonb_build_object(''acao'',''ja_existe'',''pedido_id'',v_existente); END IF;\n',
     E'  IF public.fn_shopify_espelho_tiktok(p_shopify_id) THEN\n    RETURN jsonb_build_object(''acao'',''ignorado'',''motivo'',''espelho_tiktok'',''tiktok_order_id'',public.fn_shopify_pedido_tiktok_order_id(v_sp.tags));\n  END IF;\n'),
    ('public.fn_trg_shopify_pedido_nasce_no_pago',
     E'  IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;\n',
     E'  IF public.fn_shopify_espelho_tiktok(NEW.shopify_id) THEN RETURN NEW; END IF;\n'),
    ('public.fn_trg_shopify_pedido_enfileira_bling',
     E'  IF NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;\n',
     E'  IF public.fn_shopify_espelho_tiktok(NEW.shopify_id) THEN RETURN NEW; END IF;\n'),
    ('public.trg_shopify_to_docvenda',
     E'DECLARE v_absorvido uuid;\nBEGIN\n',
     E'  IF public.fn_shopify_espelho_tiktok(NEW.shopify_id) THEN RETURN NEW; END IF;\n'),
    ('public.fn_trg_nf_b2c_prepara_pedido',
     E'     AND cd.cnpj_emitente IS NOT NULL\n   LIMIT 1;\n',
     E'  IF public.fn_shopify_espelho_tiktok(NEW.numero_pedido_loja) THEN RETURN NEW; END IF;\n')
  ) v(fn, ancora, guarda) LOOP
    d := pg_get_functiondef(r.fn::regproc);
    IF position('TIKTOK-JUNTA-SHOPIFY' in d) > 0 THEN CONTINUE; END IF;
    IF (length(d) - length(replace(d, r.ancora, ''))) / length(r.ancora) <> 1 THEN
      RAISE EXCEPTION 'TIKTOK-JUNTA-SHOPIFY: trecho de ancora nao encontrado (ou repetido) em %', r.fn;
    END IF;
    EXECUTE replace(d, r.ancora, r.ancora || g || r.guarda);
  END LOOP;

  -- Item 4: TIK nao nasce se o mesmo pedido TikTok ja vive como SHP; a fila aponta o SHP.
  d := pg_get_functiondef('public.fn_nascer_pedido_marketplace(jsonb,uuid,boolean)'::regprocedure);
  IF position('TIKTOK-JUNTA-SHOPIFY' in d) = 0 THEN
    IF position(E'  IF v_sit = 12 THEN RETURN' in d) = 0 THEN RAISE EXCEPTION 'TIKTOK-JUNTA-SHOPIFY: ancora ausente em fn_nascer_pedido_marketplace'; END IF;
    EXECUTE replace(d, E'  IF v_sit = 12 THEN RETURN', g ||
E'  SELECT p.id, p.id_externo INTO v_existente, v_id_externo
    FROM public.shopify_pedidos sp
    JOIN public.pedidos p ON p.id_externo = ''SHP-'' || replace(sp.order_name,''#'','''') AND p.cancelado_em IS NULL
   WHERE v_numero_loja IS NOT NULL
     AND public.fn_shopify_pedido_tiktok_order_id(sp.tags) = v_numero_loja
   LIMIT 1;
  IF v_existente IS NOT NULL THEN
    IF NOT p_dry_run THEN
      UPDATE public.bling_pedido_fila_mkt SET pedido_id = v_existente
       WHERE bling_pedido_id = v_bling_id AND pedido_id IS NULL;
    END IF;
    RETURN jsonb_build_object(''acao'',''ja_existe'',''pedido_id'',v_existente,''id_externo'',v_id_externo,
                              ''motivo'',''pedido TikTok ja existe como espelho Shopify vivo'');
  END IF;
  v_id_externo := NULL;
  IF v_sit = 12 THEN RETURN');
  END IF;

  -- Item 2: nº Shopify na lista de marketplace (colunas novas no fim).
  d := pg_get_viewdef('public.vw_gestao_marketplace'::regclass);
  IF position('shopify_order_name' in d) = 0 THEN
    IF position('JOIN pedido_estagio pe ON ((pe.codigo = e.estagio)))' in d) = 0 OR position(E'AS liberado_para_postar\n' in d) = 0 THEN
      RAISE EXCEPTION 'TIKTOK-JUNTA-SHOPIFY: ancora ausente em vw_gestao_marketplace';
    END IF;
    d := replace(d, 'JOIN pedido_estagio pe ON ((pe.codigo = e.estagio)))',
      E'JOIN pedido_estagio pe ON ((pe.codigo = e.estagio)))\n     LEFT JOIN LATERAL ( SELECT tk.order_name, tk.shopify_id FROM vw_shopify_tiktok_espelho tk\n                  WHERE e.marketplace_codigo = ''TIK''::text AND tk.tiktok_order_id = e.numero_marketplace\n                  ORDER BY tk.created_at_shopify DESC LIMIT 1) tk ON (true)');
    d := replace(d, E'AS liberado_para_postar\n', E'AS liberado_para_postar,\n    tk.order_name AS shopify_order_name,\n    tk.shopify_id\n');
    EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_marketplace WITH (security_invoker = true) AS ' || rtrim(d, E'; \n');
  END IF;
END $do$;