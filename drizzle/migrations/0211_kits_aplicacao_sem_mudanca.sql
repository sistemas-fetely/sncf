SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.fn_kit_salvar(p_sku text,p_nome text,p_preco numeric,p_componentes jsonb,p_sku_original text,p_shopify_product_id bigint,p_shopify_variant_id bigint,p_ativo boolean,p_campos text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r jsonb; f public.vw_kit_shopify_situacao; k public.produto_kit; cs jsonb;
BEGIN
 IF NOT(public.usuario_tem_acao('acao.produto_kit_editar',auth.uid()) OR public.has_role(auth.uid(),'super_admin')) THEN RAISE EXCEPTION 'Sem permissão para editar kit.' USING errcode='42501'; END IF;
 IF p_campos IS NULL OR cardinality(p_campos)=0 OR EXISTS(SELECT 1 FROM unnest(p_campos) c WHERE c IS NULL OR c NOT IN ('nome','preco','ativo','composicao')) THEN RAISE EXCEPTION 'Selecione células válidas do kit.'; END IF;
 SELECT * INTO f FROM public.vw_kit_shopify_situacao WHERE kit_variant_id=p_shopify_variant_id::text;
 IF NOT FOUND OR f.product_id<>p_shopify_product_id::text THEN RAISE EXCEPTION 'Kit não encontrado no espelho Shopify.'; END IF;
 IF jsonb_array_length(f.bloqueios_acao)>0 THEN RAISE EXCEPTION '%',f.bloqueios_acao; END IF;
 IF p_sku_original IS NOT NULL THEN
 SELECT * INTO k FROM public.produto_kit WHERE sku=p_sku_original FOR UPDATE;
 IF NOT FOUND OR k.shopify_variant_id IS DISTINCT FROM p_shopify_variant_id THEN RAISE EXCEPTION 'Vínculo Shopify divergente.'; END IF;
 IF p_sku IS DISTINCT FROM p_sku_original THEN RAISE EXCEPTION 'Aplicação de células não altera o código do kit.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(f.celulas) c WHERE c->>'campo'=ANY(p_campos)) THEN RETURN jsonb_build_object('ok',true,'sem_mudanca',true,'sku',k.sku); END IF;
 SELECT jsonb_agg(jsonb_build_object('sku',componente_sku,'quantidade',quantidade) ORDER BY componente_sku) INTO cs FROM public.produto_kit_componente WHERE kit_sku=k.sku;
 ELSE
 IF EXISTS(SELECT 1 FROM public.produto_kit WHERE shopify_variant_id=p_shopify_variant_id) THEN RAISE EXCEPTION 'Kit já captado; atualize a tela.'; END IF;
 END IF;
 r:=public.fn_kit_salvar(p_sku,CASE WHEN p_sku_original IS NULL OR 'nome'=ANY(p_campos) THEN f.nome ELSE k.nome END,
 CASE WHEN p_sku_original IS NULL OR 'preco'=ANY(p_campos) THEN f.preco ELSE k.preco_venda END,
 CASE WHEN p_sku_original IS NULL OR 'composicao'=ANY(p_campos) THEN f.componentes ELSE cs END,p_sku_original);
 UPDATE public.produto_kit SET shopify_product_id=p_shopify_product_id,shopify_variant_id=p_shopify_variant_id,
 ativo=CASE WHEN p_sku_original IS NULL OR 'ativo'=ANY(p_campos) THEN f.ativo ELSE k.ativo END WHERE sku=r->>'sku';
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.fn_kit_salvar(text,text,numeric,jsonb,text,bigint,bigint,boolean,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.fn_kit_salvar(text,text,numeric,jsonb,text,bigint,bigint,boolean,text[]) TO authenticated,service_role;