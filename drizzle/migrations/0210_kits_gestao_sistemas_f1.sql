SET LOCAL lock_timeout = '3s';
CREATE TABLE public.produto_kit_sistema_dim (slug text PRIMARY KEY,rotulo text NOT NULL,ordem integer NOT NULL,ativo boolean NOT NULL DEFAULT false,cor text NOT NULL DEFAULT 'primary');
GRANT SELECT ON public.produto_kit_sistema_dim TO authenticated;
GRANT ALL ON public.produto_kit_sistema_dim TO service_role;
ALTER TABLE public.produto_kit_sistema_dim ENABLE ROW LEVEL SECURITY;
CREATE POLICY leitura_autenticada ON public.produto_kit_sistema_dim FOR SELECT TO authenticated USING(true);
INSERT INTO public.produto_kit_sistema_dim(slug,rotulo,ordem,ativo) VALUES ('shopify','Shopify',10,true),('bling','Bling',20,true),('ml','Mercado Livre',30,false),('shopee','Shopee',40,false),('tiktok','TikTok',50,false),('venda_direta','Venda direta',60,false);
CREATE TABLE public.shopify_kit_origem (variant_id text PRIMARY KEY,product_id text NOT NULL,nome text NOT NULL,variante text,preco numeric,ativo boolean NOT NULL,lido_em timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.shopify_kit_origem TO authenticated;
GRANT ALL ON public.shopify_kit_origem TO service_role;
ALTER TABLE public.shopify_kit_origem ENABLE ROW LEVEL SECURITY;
CREATE POLICY leitura_autenticada ON public.shopify_kit_origem FOR SELECT TO authenticated USING(true);
CREATE TABLE public.bling_kit_espelho (kit_sku text PRIMARY KEY REFERENCES public.produto_kit(sku) ON UPDATE CASCADE ON DELETE CASCADE,bling_produto_id bigint,payload jsonb,erro text,lido_em timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.bling_kit_espelho TO authenticated;
GRANT ALL ON public.bling_kit_espelho TO service_role;
ALTER TABLE public.bling_kit_espelho ENABLE ROW LEVEL SECURITY;
CREATE POLICY leitura_autenticada ON public.bling_kit_espelho FOR SELECT TO authenticated USING(true);
CREATE OR REPLACE VIEW public.vw_kit_shopify_situacao WITH(security_invoker=true) AS
WITH resolvidos AS MATERIALIZED (
 SELECT c.*,r.sku,r.ativo componente_ativo FROM public.shopify_kit_componente c LEFT JOIN LATERAL (
 SELECT min(p.sku) sku,bool_and(p.ativo) ativo FROM public.sncf_produtos p
 WHERE (nullif(c.componente_sku,'') IS NOT NULL AND p.codigo_externo=c.componente_sku)
 OR (NOT EXISTS(SELECT 1 FROM public.sncf_produtos x WHERE nullif(c.componente_sku,'') IS NOT NULL AND x.codigo_externo=c.componente_sku) AND nullif(c.componente_barcode,'') IS NOT NULL AND p.ean=c.componente_barcode)
 HAVING count(*)=1) r ON true
), soma AS (SELECT kit_variant_id,sku,sum(quantidade) quantidade FROM resolvidos WHERE sku IS NOT NULL GROUP BY kit_variant_id,sku),
compostos AS (
 SELECT c.kit_variant_id,min(c.kit_shopify_id) product_id,
 coalesce((SELECT jsonb_agg(jsonb_build_object('sku',s.sku,'quantidade',s.quantidade) ORDER BY s.sku) FROM soma s WHERE s.kit_variant_id=c.kit_variant_id),'[]'::jsonb) componentes,
 coalesce(jsonb_agg(to_jsonb('Componente não resolvido ou inativo: '||coalesce(c.componente_sku,c.componente_barcode,c.componente_variant_id))) FILTER(WHERE c.sku IS NULL OR NOT c.componente_ativo),'[]'::jsonb) bloqueios
 FROM resolvidos c GROUP BY c.kit_variant_id
), fonte AS (
 SELECT c.kit_variant_id,c.product_id,k.sku,coalesce(o.nome,p.title) nome,coalesce(o.preco,(v.j->>'price')::numeric) preco,coalesce(o.ativo,p.status='active') ativo,c.componentes,c.bloqueios,
 k.nome nome_sncf,k.preco_venda preco_sncf,k.ativo ativo_sncf,
 coalesce((SELECT jsonb_agg(jsonb_build_object('sku',x.componente_sku,'quantidade',x.quantidade) ORDER BY x.componente_sku) FROM public.produto_kit_componente x WHERE x.kit_sku=k.sku),'[]'::jsonb) componentes_sncf
 FROM compostos c LEFT JOIN public.produto_kit k ON k.shopify_variant_id::text=c.kit_variant_id
 LEFT JOIN public.shopify_kit_origem o ON o.variant_id=c.kit_variant_id LEFT JOIN public.shopify_produtos p ON p.shopify_id=c.product_id
 LEFT JOIN LATERAL(SELECT j FROM jsonb_array_elements(coalesce(p.variants,'[]'::jsonb)) j WHERE j->>'id'=c.kit_variant_id LIMIT 1) v ON true
)
SELECT f.*,sku IS NULL falta_criar,
 bloqueios||CASE WHEN nome IS NULL OR preco IS NULL OR ativo IS NULL THEN jsonb_build_array('Dados do kit ainda não lidos; aguarde a leitura do Shopify.') ELSE '[]'::jsonb END bloqueios_acao,
 coalesce((SELECT jsonb_agg(jsonb_build_object('campo',d.campo,'de',d.de,'para',d.para)) FROM (VALUES
 ('nome',to_jsonb(nome_sncf),to_jsonb(nome)),('preco',to_jsonb(preco_sncf),to_jsonb(preco)),('ativo',to_jsonb(ativo_sncf),to_jsonb(ativo)),('composicao',componentes_sncf,componentes)) d(campo,de,para) WHERE sku IS NOT NULL AND d.de IS DISTINCT FROM d.para),'[]'::jsonb) celulas FROM fonte f;
GRANT SELECT ON public.vw_kit_shopify_situacao TO authenticated,service_role;
CREATE OR REPLACE VIEW public.vw_kit_bling_situacao WITH(security_invoker=true) AS
WITH cache AS MATERIALIZED (SELECT sku,min(bling_produto_id) id FROM public.bling_produtos_cache GROUP BY sku HAVING count(DISTINCT bling_produto_id)=1),
comp AS MATERIALIZED (
 SELECT c.kit_sku,c.componente_sku,c.quantidade,coalesce(x.bling_id_canonico::bigint,ca.id,ce.id,cc.id) id
 FROM public.produto_kit_componente c JOIN public.sncf_produtos p ON p.sku=c.componente_sku LEFT JOIN public.vw_produto_crosswalk x ON x.sku=p.sku
 LEFT JOIN cache ca ON ca.sku=p.sku LEFT JOIN cache ce ON ce.sku=p.codigo_externo LEFT JOIN cache cc ON cc.sku=p.cod_cadastro
), fonte AS (
 SELECT k.sku,k.nome,k.preco_venda preco,k.ativo,coalesce(k.bling_produto_id,ca.id) bling_produto_id,e.payload,e.erro,e.lido_em,
 coalesce((SELECT jsonb_agg(jsonb_build_object('sku',c.componente_sku,'quantidade',c.quantidade,'bling_id',c.id) ORDER BY c.componente_sku) FROM comp c WHERE c.kit_sku=k.sku),'[]'::jsonb) componentes,
 coalesce((SELECT jsonb_agg(to_jsonb('Componente sem ID no Bling: '||c.componente_sku)) FROM comp c WHERE c.kit_sku=k.sku AND c.id IS NULL),'[]'::jsonb) bloqueios,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'quantidade',c.qtd) ORDER BY c.id) FROM (SELECT id,sum(quantidade) qtd FROM comp WHERE kit_sku=k.sku GROUP BY id) c),'[]'::jsonb) composicao_sncf,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'quantidade',c.qtd) ORDER BY c.id) FROM (SELECT (j->'produto'->>'id')::bigint id,sum((j->>'quantidade')::numeric) qtd FROM jsonb_array_elements(coalesce(e.payload->'estrutura'->'componentes','[]'::jsonb)) j GROUP BY 1) c),'[]'::jsonb) composicao_bling
 FROM public.produto_kit k LEFT JOIN cache ca ON ca.sku=k.sku LEFT JOIN public.bling_kit_espelho e ON e.kit_sku=k.sku
)
SELECT f.*,bling_produto_id IS NULL falta_criar,
 coalesce((SELECT jsonb_agg(jsonb_build_object('campo',d.campo,'de',d.de,'para',d.para)) FROM (VALUES
 ('nome',payload->'nome',to_jsonb(nome)),('preco',payload->'preco',to_jsonb(preco)),('ativo',to_jsonb(payload->>'situacao'='A'),to_jsonb(ativo)),('composicao',composicao_bling,composicao_sncf)) d(campo,de,para) WHERE payload IS NOT NULL AND erro IS NULL AND d.de IS DISTINCT FROM d.para),'[]'::jsonb) celulas FROM fonte f;
GRANT SELECT ON public.vw_kit_bling_situacao TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.fn_kit_salvar(p_sku text,p_nome text,p_preco numeric,p_componentes jsonb,p_sku_original text,p_shopify_product_id bigint,p_shopify_variant_id bigint,p_ativo boolean,p_campos text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r jsonb; f public.vw_kit_shopify_situacao; k public.produto_kit; cs jsonb;
BEGIN
 IF NOT(public.usuario_tem_acao('acao.produto_kit_editar',auth.uid()) OR public.has_role(auth.uid(),'super_admin')) THEN RAISE EXCEPTION 'Sem permissão para editar kit.' USING errcode='42501'; END IF;
 SELECT * INTO f FROM public.vw_kit_shopify_situacao WHERE kit_variant_id=p_shopify_variant_id::text;
 IF NOT FOUND OR f.product_id<>p_shopify_product_id::text THEN RAISE EXCEPTION 'Kit não encontrado no espelho Shopify.'; END IF;
 IF jsonb_array_length(f.bloqueios_acao)>0 THEN RAISE EXCEPTION '%',f.bloqueios_acao; END IF;
 IF p_sku_original IS NOT NULL THEN
 SELECT * INTO k FROM public.produto_kit WHERE sku=p_sku_original FOR UPDATE;
 IF NOT FOUND OR k.shopify_variant_id IS DISTINCT FROM p_shopify_variant_id THEN RAISE EXCEPTION 'Vínculo Shopify divergente.'; END IF;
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
INSERT INTO public.produto_kit_evento_tipo_dim(codigo,rotulo,ordem) VALUES ('bling_criado','Kit criado no Bling',60),('bling_corrigido','Kit corrigido no Bling',70) ON CONFLICT(codigo) DO NOTHING;
CREATE OR REPLACE FUNCTION public.fn_kit_bling_registrar(p_sku text,p_id bigint,p_tipo text,p_detalhe jsonb,p_usuario uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_tipo NOT IN ('bling_criado','bling_corrigido') OR p_id<=0 THEN RAISE EXCEPTION 'Registro Bling inválido.'; END IF;
 UPDATE public.produto_kit SET bling_produto_id=p_id WHERE sku=p_sku AND (bling_produto_id IS NULL OR bling_produto_id=p_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Kit ausente ou vínculo Bling divergente.'; END IF;
 INSERT INTO public.produto_kit_evento(kit_sku,tipo,detalhe,por) VALUES(p_sku,p_tipo,p_detalhe,p_usuario);
END $$;
REVOKE ALL ON FUNCTION public.fn_kit_bling_registrar(text,bigint,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_kit_bling_registrar(text,bigint,text,jsonb,uuid) TO service_role;
COMMENT ON VIEW public.vw_kit_bling_situacao IS 'Vínculo efetivo considera cache único legado do piloto; composição comparada em lote, sem função por linha. Nenhuma leitura grava no Bling.';