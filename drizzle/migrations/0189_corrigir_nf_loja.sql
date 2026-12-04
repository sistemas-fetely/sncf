DO $mig$
DECLARE v_def text; v_new text;
BEGIN
  SET LOCAL lock_timeout = '3s';

  -- CORRIGIR-NF-LOJA (04/12/2026, decisão Flavio, caso SHP-1744).
  -- ===== A) núcleo da Correção de NF aceita pedido do site editado na loja =====
  v_def := pg_get_functiondef('public.abrir_correcao_nf_core(uuid,text,uuid,boolean,boolean,text)'::regprocedure);
  IF v_def NOT LIKE '%v_loja boolean%' THEN
    v_new := replace(v_def, 'v_opcoes jsonb; v_cd record;', 'v_opcoes jsonb; v_cd record; v_loja boolean := false;');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch core 1'; END IF; v_def := v_new;
    v_new := replace(v_def, E'  ELSE\n    IF p.canal <> ''B2B'' OR v_canal <> ''b2b'' THEN',
      E'  ELSIF p.canal = ''B2C'' AND p.recebido_via = ''shopify'' THEN\n    -- CORRIGIR-NF-LOJA (04/12/2026, decisão Flavio, caso SHP-1744): pedido do site só corrige NF quando foi editado na loja depois da nota.\n    IF NOT EXISTS (SELECT 1 FROM public.fn_b2c_diff_loja(ARRAY[p.id])) THEN\n      RAISE EXCEPTION ''Pedido % (site) não foi editado na loja depois da NF — não há o que corrigir.'', p.id_externo; END IF;\n    v_loja := true;\n  ELSE\n    IF p.canal <> ''B2B'' OR v_canal <> ''b2b'' THEN');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch core 2'; END IF; v_def := v_new;
    v_new := replace(v_def, 'VALUES (v_num, CASE WHEN v_vd THEN v_canal ELSE ''b2b'' END,', 'VALUES (v_num, CASE WHEN v_vd OR v_loja THEN v_canal ELSE ''b2b'' END,');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch core 3'; END IF; v_def := v_new;
    v_new := replace(v_def, '''centros_emitentes'', CASE WHEN v_vd THEN', '''centros_emitentes'', CASE WHEN v_vd OR v_loja THEN');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch core 4'; END IF;
    EXECUTE v_new;
  END IF;

  -- ===== B) NF nova com os itens vigentes da loja =====
  v_def := pg_get_functiondef('public.fn_refaturar_dados_nf_substituta(uuid)'::regprocedure);
  IF v_def NOT LIKE '%v_shp_id text%' THEN
    v_new := replace(v_def, 'v_soma_final numeric;', 'v_soma_final numeric; v_shp_id text; v_shp_sub numeric; v_shp_frete numeric;');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch dados 1'; END IF; v_def := v_new;
    v_new := replace(v_def, E'  -- ORIGEM-DO-CADASTRO (19/11/2026, decisão Flavio): origem fiscal vem do cadastro (sncf_produtos.origem_fisc), nunca de padrão fixo.\n',
      E'  -- CORRIGIR-NF-LOJA (04/12/2026, decisão Flavio, caso SHP-1744): pedido do site editado na loja depois da NF →\n  -- a NF nova sai com os itens VIGENTES da loja (não com os da NF original); valor = subtotal e frete atuais da loja.\n  IF d.finalidade = ''refaturar'' AND d.canal = ''b2c'' THEN\n    SELECT sp.shopify_id, coalesce(sp.subtotal, sp.total - coalesce(sp.shipping_cost,0)), coalesce(sp.shipping_cost,0)\n      INTO v_shp_id, v_shp_sub, v_shp_frete\n      FROM pedidos p JOIN shopify_pedidos sp ON sp.order_name = ''#'' || substr(p.id_externo, 5)\n     WHERE p.id = d.pedido_id AND p.recebido_via = ''shopify'' AND p.id_externo LIKE ''SHP-%'';\n    IF v_shp_id IS NULL THEN RAISE EXCEPTION ''Correção % sem pedido da loja para ler os itens atuais. Nada gerado.'', d.numero; END IF;\n    SELECT jsonb_agg(jsonb_build_object(\n             ''sku'', i->>''sku'', ''descricao'', i->>''descricao'', ''unidade'', ''UN'',\n             ''quantidade'', (i->>''quantidade'')::numeric, ''valor'', (i->>''valor_unitario'')::numeric,\n             ''ncm'', (SELECT s.ncm FROM sncf_produtos s WHERE s.sku = i->>''sku''),\n             ''origem'', (SELECT nullif(btrim(s.origem_fisc),'''')::int FROM sncf_produtos s WHERE s.sku = i->>''sku'')) ORDER BY ord)\n      INTO v_itens FROM jsonb_array_elements(public.fn_b2c_itens_loja(v_shp_id)) WITH ORDINALITY AS t(i, ord);\n    IF coalesce(jsonb_array_length(v_itens),0) = 0 THEN RAISE EXCEPTION ''Pedido da loja sem itens vigentes (correção %). Nada gerado.'', d.numero; END IF;\n  END IF;\n  -- ORIGEM-DO-CADASTRO (19/11/2026, decisão Flavio): origem fiscal vem do cadastro (sncf_produtos.origem_fisc), nunca de padrão fixo.\n');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch dados 2'; END IF; v_def := v_new;
    v_new := replace(v_def, E'  v_base := round(coalesce(v_nf.valor_nota, 0) - v_frete, 2);\n',
      E'  IF v_shp_id IS NOT NULL THEN v_frete := v_shp_frete; END IF;\n  v_base := round(CASE WHEN v_shp_id IS NOT NULL THEN v_shp_sub ELSE coalesce(v_nf.valor_nota, 0) - v_frete END, 2);\n');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch dados 3'; END IF;
    EXECUTE v_new;
  END IF;

  -- ===== C) NF nova autorizada → o pedido passa a ter os itens dela =====
  v_def := pg_get_functiondef('public.fn_trg_nf_refaturar_substitui()'::regprocedure);
  IF v_def NOT LIKE '%fn_b2c_itens_da_nf%' THEN
    v_new := replace(v_def, E'    UPDATE pedidos SET nf_numero = NEW.numero, nf_data = NEW.data_emissao WHERE id = NEW.pedido_venda_id;\n',
      E'    UPDATE pedidos SET nf_numero = NEW.numero, nf_data = NEW.data_emissao WHERE id = NEW.pedido_venda_id;\n    -- CORRIGIR-NF-LOJA (04/12/2026): pedido do site editado na loja → itens do pedido passam a ser os da NF nova.\n    -- Falha aqui não desfaz a substituição: fica visível no pedido e a Mesa segue travada.\n    IF d.canal = ''b2c'' THEN\n      BEGIN PERFORM public.fn_b2c_itens_da_nf(NEW.pedido_venda_id, NEW.id);\n      EXCEPTION WHEN OTHERS THEN\n        INSERT INTO pedido_eventos (pedido_id, tipo_evento, descricao, metadata, automatico)\n        VALUES (NEW.pedido_venda_id, ''erro_automacao'', format(''%s · NF nova %s vinculada, mas os itens do pedido não foram atualizados: %s'', d.numero, coalesce(NEW.numero,''?''), SQLERRM),\n                jsonb_build_object(''erro_origem'', ''fn_b2c_itens_da_nf'', ''devolucao_id'', d.id, ''nf_id'', NEW.id), true);\n      END;\n    END IF;\n');
    IF v_new = v_def THEN RAISE EXCEPTION 'patch substitui'; END IF;
    EXECUTE v_new;
  END IF;
END $mig$;

CREATE OR REPLACE FUNCTION public.fn_b2c_itens_da_nf(p_pedido_id uuid, p_nf_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
-- CORRIGIR-NF-LOJA (04/12/2026): NOTA-MANDA-NA-CARGA — os itens do pedido B2C passam a ser os da NF nova
-- (mesma régua de fn_hidratar_pedido_b2c, sem tocar endereço). NF sem itens legíveis = itens vigentes da loja.
DECLARE n record; v_itens jsonb; v_bruto numeric; v_fonte text := 'nf'; v_shp text; v_sub numeric; v_tot numeric;
BEGIN
  SELECT itens_json, valor_nota, numero INTO n FROM nfs_emitidas WHERE id = p_nf_id;
  IF jsonb_typeof(n.itens_json) = 'array' AND jsonb_array_length(n.itens_json) > 0
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(n.itens_json) i WHERE nullif(btrim(coalesce(i->>'codigo','')),'') IS NULL) THEN
    SELECT jsonb_agg(jsonb_build_object('sku', i->>'codigo', 'descricao', i->>'descricao',
             'quantidade', trim_scale((i->>'quantidade')::numeric), 'valor_unitario', round((i->>'valor')::numeric, 2)) ORDER BY ord),
           round(sum(coalesce((i->>'valor_total')::numeric, (i->>'quantidade')::numeric * (i->>'valor')::numeric)), 2)
      INTO v_itens, v_bruto FROM jsonb_array_elements(n.itens_json) WITH ORDINALITY AS t(i, ord);
    v_tot := n.valor_nota;
  ELSE
    v_fonte := 'loja';
    SELECT sp.shopify_id, coalesce(sp.subtotal, sp.total), sp.total INTO v_shp, v_sub, v_tot
      FROM pedidos p JOIN shopify_pedidos sp ON sp.order_name = '#' || substr(p.id_externo, 5) WHERE p.id = p_pedido_id;
    v_itens := public.fn_b2c_itens_loja(v_shp); v_bruto := v_sub;
  END IF;
  IF coalesce(jsonb_array_length(v_itens),0) = 0 THEN RAISE EXCEPTION 'NF % sem itens e loja sem itens vigentes.', n.numero; END IF;
  UPDATE pedidos SET itens_json = v_itens, valor_bruto = v_bruto, valor_liquido = coalesce(v_tot, valor_liquido) WHERE id = p_pedido_id;
  RETURN jsonb_build_object('ok', true, 'fonte', v_fonte, 'itens', jsonb_array_length(v_itens));
END $f$;

-- ===== D) Mesa SP: estado da correção na faixa + "Pedir NF nova" =====
DROP FUNCTION IF EXISTS public.fn_mesa_sp_edicoes_loja(uuid[]);
CREATE FUNCTION public.fn_mesa_sp_edicoes_loja(p_pedido_ids uuid[])
RETURNS TABLE(pedido_id uuid, nf_numero text, itens jsonb, correcao_numero text, correcao_passo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT d.pedido_id, p.nf_numero, d.diff, c.numero,
         CASE WHEN c.id IS NULL THEN NULL
              WHEN c.nf_sub_status = 'erro' OR c.reenvio_status = 'erro' THEN 'Erro ao gerar a NF nova: ' || coalesce(c.nf_sub_erro, c.reenvio_erro, '?')
              WHEN c.nf_sub_status = 'rascunho' THEN 'NF nova ' || coalesce(c.nf_sub_numero, '') || ' em rascunho no Bling — Fiscal: conferir e transmitir'
              WHEN o.situacao = 'cancelada' OR o.anulada_por_devolucao_em IS NOT NULL THEN 'NF antiga anulada — sistema gerando a NF nova no Bling'
              ELSE 'Fiscal: cancelar a NF ' || coalesce(o.numero, '?') || ' no Bling (ou autorizar a NF de entrada)' END
    FROM public.fn_b2c_diff_loja(p_pedido_ids) d
    JOIN public.pedidos p ON p.id = d.pedido_id
    LEFT JOIN LATERAL (SELECT dv.* FROM public.devolucao dv
                        WHERE dv.pedido_id = d.pedido_id AND dv.finalidade = 'refaturar' AND dv.status NOT IN ('cancelada','encerrada')
                        ORDER BY dv.criado_em DESC LIMIT 1) c ON true
    LEFT JOIN public.nfs_emitidas o ON o.id = c.nf_original_id;
$f$;

CREATE OR REPLACE FUNCTION public.fn_mesa_sp_trava_edicao_loja(p_pedido_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_nf text; v_n int; v_cor text;
BEGIN
  SELECT e.nf_numero, jsonb_array_length(e.itens), e.correcao_numero INTO v_nf, v_n, v_cor
    FROM public.fn_mesa_sp_edicoes_loja(ARRAY[p_pedido_id]) e;
  IF FOUND THEN
    RAISE EXCEPTION 'Pedido editado na loja depois da NF % — % item(ns) não batem com o pedido atual. Não segue na mesa: %', coalesce(v_nf,'?'), v_n,
      CASE WHEN v_cor IS NOT NULL THEN 'NF nova já pedida (' || v_cor || '), aguardando o Fiscal.' ELSE 'peça a NF nova.' END
      USING ERRCODE = '22023';
  END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.fn_mesa_sp_pedir_nf_nova(p_pedido_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
-- CORRIGIR-NF-LOJA (04/12/2026, decisão Flavio): a Mesa pede a NF nova de pedido do site editado na loja.
-- Abre a Correção de NF (COR-) com o motivo montado pelo sistema; o Fiscal anula a NF antiga e transmite a nova.
DECLARE e record; v_motivo text; v_r jsonb;
BEGIN
  IF coalesce(auth.role(),'') IN ('anon','authenticated') AND NOT public.usuario_tem_acao('acao.expedicao_sp_operar') THEN
    RAISE EXCEPTION 'Sem permissão para esta ação (acao.expedicao_sp_operar).' USING ERRCODE = '42501'; END IF;
  PERFORM public.fn_mesa_sp_trava_cancelamento(p_pedido_id);
  SELECT * INTO e FROM public.fn_mesa_sp_edicoes_loja(ARRAY[p_pedido_id]);
  IF NOT FOUND THEN RAISE EXCEPTION 'Este pedido não tem edição da loja pendente de NF.'; END IF;
  IF e.correcao_numero IS NOT NULL THEN RAISE EXCEPTION 'NF nova já pedida (%).', e.correcao_numero; END IF;
  SELECT format('Pedido editado na loja depois da NF %s. NF nova sai com os itens atuais da loja: %s.', coalesce(e.nf_numero,'?'),
           string_agg(CASE WHEN (i->>'qtd_loja')::numeric = 0 THEN 'sai ' || (i->>'sku')
                           WHEN (i->>'qtd_pedido')::numeric = 0 THEN 'entra ' || (i->>'qtd_loja') || 'x ' || (i->>'sku')
                           ELSE (i->>'sku') || ' de ' || (i->>'qtd_pedido') || ' para ' || (i->>'qtd_loja') END, '; '))
    INTO v_motivo FROM jsonb_array_elements(e.itens) i;
  v_r := public.abrir_correcao_nf_core(p_pedido_id, v_motivo, auth.uid(), false, true, NULL);
  RETURN v_r;
END $f$;

REVOKE ALL ON FUNCTION public.fn_b2c_itens_da_nf(uuid, uuid), public.fn_mesa_sp_edicoes_loja(uuid[]), public.fn_mesa_sp_pedir_nf_nova(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mesa_sp_edicoes_loja(uuid[]), public.fn_mesa_sp_pedir_nf_nova(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_b2c_itens_da_nf(uuid, uuid) TO service_role;