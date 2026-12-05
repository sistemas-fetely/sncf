SET LOCAL lock_timeout = '3s';

CREATE TABLE public.ncm_nf_confirmacao (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sku text NOT NULL,
 cod_cadastro text,
 nf_numero text NOT NULL,
 ncm_nf text NOT NULL,
 ncm_cadastro text NOT NULL,
 confirmado_por uuid NOT NULL,
 confirmado_em timestamptz NOT NULL DEFAULT now(),
 UNIQUE (sku, nf_numero, ncm_nf, ncm_cadastro)
);
GRANT SELECT ON public.ncm_nf_confirmacao TO authenticated;
GRANT ALL ON public.ncm_nf_confirmacao TO service_role;
ALTER TABLE public.ncm_nf_confirmacao ENABLE ROW LEVEL SECURITY;
CREATE POLICY ncm_nf_confirmacao_leitura ON public.ncm_nf_confirmacao FOR SELECT TO authenticated USING (true);

CREATE OR REPLACE FUNCTION public.fn_ncm_nf_confirmar_planilha(p_sku text, p_nf_numero text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO public, pg_temp
AS $function$
DECLARE v public.vw_nf_cadastro_confronto; v_id uuid; v_uid uuid := auth.uid();
BEGIN
 IF v_uid IS NULL OR NOT COALESCE(public.usuario_tem_acao('acao.produto_importar_planilha_cadastro'), false) THEN
  RAISE EXCEPTION 'Sem permissão para aplicar catálogo.';
 END IF;
 -- O NCM do cadastro fica estável durante a confirmação; não alteramos o produto.
 PERFORM 1 FROM public.sncf_produtos WHERE sku = p_sku FOR SHARE;
 SELECT c.* INTO v FROM public.vw_nf_cadastro_confronto c
 WHERE c.sku = p_sku AND c.nf_numero = p_nf_numero AND c.situacao = 'diverge'
 AND c.fase IN ('ativo','pre_venda')
 AND EXISTS (SELECT 1 FROM public.divergencia_regra r WHERE r.slug = 'sncf_ncm_diverge_nf' AND r.ativo);
 IF NOT FOUND THEN RAISE EXCEPTION 'Divergência NCM × NF não existe mais para este produto e esta NF.'; END IF;
 INSERT INTO public.ncm_nf_confirmacao(sku,cod_cadastro,nf_numero,ncm_nf,ncm_cadastro,confirmado_por)
 VALUES(v.sku,v.cod_cadastro,v.nf_numero,v.ncm_nf,v.ncm_cadastro,v_uid)
 ON CONFLICT(sku,nf_numero,ncm_nf,ncm_cadastro) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN
  SELECT id INTO v_id FROM public.ncm_nf_confirmacao
  WHERE sku=v.sku AND nf_numero=v.nf_numero AND ncm_nf=v.ncm_nf AND ncm_cadastro=v.ncm_cadastro;
 END IF;
 RETURN jsonb_build_object('ok',true,'id',v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_ncm_nf_confirmar_planilha(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ncm_nf_confirmar_planilha(text,text) TO authenticated, service_role;

-- Só o ramo14 é modificado. A MV depende desta view e mantém estrutura,
-- índices, grants, gatilhos e o refresh concorrente já existente.
DO $patch$
DECLARE v_sql text; v_antes text := $antes$WHERE c_1.situacao = 'diverge'::text AND (c_1.fase = ANY (ARRAY['ativo'::text, 'pre_venda'::text]))$antes$;
BEGIN
 v_sql := pg_get_viewdef('public.vw_conciliacao_fila_todas'::regclass,true);
 IF (length(v_sql)-length(replace(v_sql,v_antes,''))) / length(v_antes) <> 1 THEN
  RAISE EXCEPTION 'patch ramo14: trecho esperado não encontrado uma única vez';
 END IF;
 v_sql := replace(v_sql,v_antes,v_antes || $depois$
 AND NOT EXISTS (
  SELECT 1 FROM public.ncm_nf_confirmacao cn
  WHERE cn.sku = c_1.sku AND cn.nf_numero = c_1.nf_numero
    AND cn.ncm_nf = c_1.ncm_nf AND cn.ncm_cadastro = c_1.ncm_cadastro
 )$depois$);
 EXECUTE 'CREATE OR REPLACE VIEW public.vw_conciliacao_fila_todas WITH (security_invoker=true) AS ' || v_sql;
END $patch$;

CREATE TRIGGER trg_conciliacao_fila_marcar
AFTER INSERT OR UPDATE OR DELETE ON public.ncm_nf_confirmacao
FOR EACH ROW EXECUTE FUNCTION public.fn_trg_conciliacao_fila_marcar();
-- Marca a nova definição como pendente sem executar o refresh nesta migration.
SELECT public.fn_conciliacao_fila_marcar();