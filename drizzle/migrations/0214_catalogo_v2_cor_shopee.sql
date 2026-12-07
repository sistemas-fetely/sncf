SET LOCAL lock_timeout = '3s';
ALTER TABLE public.sncf_produtos ADD COLUMN IF NOT EXISTS cor_shopee text;
ALTER TABLE public.sncf_produtos ADD CONSTRAINT sncf_produtos_cor_shopee_30 CHECK (char_length(cor_shopee) <= 30) NOT VALID;
COMMENT ON COLUMN public.sncf_produtos.cor_shopee IS 'Nome Cor - Shopee: opcional, até 30 caracteres; vazio na planilha limpa para null. Exclusivo SNCF, consumido apenas pelo gerador Shopee; nunca FOP/Bling/Shopify/XPM/ML.';
INSERT INTO public.produto_ficha_nascimento (campo,bloco,rotulo,descricao,dono,onde_resolver,porta_escrita,importavel_planilha,obrigatorio,conta_como_furo,contexto_planilha,ordem,regra_formato,regra_parametro)
VALUES ('cor_shopee','comercial','Nome Cor - Shopee','Nome opcional para a variação Shopee, até 30 caracteres. Vazio na planilha limpa para null; só SNCF.','fetely','SNCF','sncf',true,false,false,false,54,'tamanho_max','{"n":30}'::jsonb)
ON CONFLICT (campo) DO UPDATE SET rotulo=excluded.rotulo,descricao=excluded.descricao,onde_resolver=excluded.onde_resolver,porta_escrita=excluded.porta_escrita,importavel_planilha=true,regra_formato=excluded.regra_formato,regra_parametro=excluded.regra_parametro;
DO $patch$
DECLARE def text; original text := 'IF txt IS NULL THEN RAISE EXCEPTION ''Valor vazio não é aplicado.''; END IF;';
BEGIN
  SELECT pg_get_functiondef('public.fn_catalogo_aplicar_locais(uuid[],uuid)'::regprocedure) INTO def;
  IF position(original IN def) = 0 THEN RAISE EXCEPTION 'Guarda de vazio esperada não encontrada em fn_catalogo_aplicar_locais.'; END IF;
  EXECUTE replace(def,original,'IF txt IS NULL AND m.campo <> ''cor_shopee'' THEN RAISE EXCEPTION ''Valor vazio não é aplicado.''; END IF;');
  IF pg_get_functiondef('public.fn_upsert_catalogo(jsonb)'::regprocedure) ~ 'cor_shopee' THEN RAISE EXCEPTION 'Espelho FOP não pode escrever cor_shopee'; END IF;
  IF EXISTS (SELECT 1 FROM public.produto_campo_destino WHERE campo='cor_shopee' AND ativo) THEN RAISE EXCEPTION 'cor_shopee não pode ter destino externo'; END IF;
END $patch$;