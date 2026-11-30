SET LOCAL lock_timeout = '3s';
ALTER TABLE public.sncf_produtos ADD COLUMN nome_comercial_ml text;
ALTER TABLE public.sncf_produtos ADD CONSTRAINT sncf_produtos_nome_comercial_ml_60 CHECK (char_length(nome_comercial_ml) <= 60);
INSERT INTO public.produto_ficha_nascimento (campo,bloco,rotulo,descricao,dono,onde_resolver,porta_escrita,importavel_planilha,obrigatorio,conta_como_furo,contexto_planilha,ordem,regra_formato,regra_parametro)
SELECT 'nome_comercial_ml',bloco,'Nome comercial Meli (60 caracteres)','Título opcional para anúncio no Mercado Livre. Máximo 60 caracteres; vazio na planilha não altera o valor.',dono,onde_resolver,porta_escrita,true,false,false,false,51,'tamanho_max','{"n":60}'::jsonb
FROM public.produto_ficha_nascimento WHERE campo='nome_comercial';
DO $migration$
DECLARE original text; novo text;
BEGIN
SELECT pg_get_functiondef('public.fn_upsert_catalogo(jsonb)'::regprocedure) INTO original;
IF strpos(original,'is_vela_numerica, preco_site)')=0 OR strpos(original,'is_vela_numerica boolean, preco_site numeric)')=0 OR strpos(original,'preco_site = excluded.preco_site,')=0 THEN RAISE EXCEPTION 'Contrato fn_upsert_catalogo diferente do conferido; revisão necessária'; END IF;
novo := replace(original,'is_vela_numerica, preco_site)','is_vela_numerica, preco_site, nome_comercial_ml)');
novo := replace(novo,'case when e ? ''preco_site'' then x.preco_site else a.preco_site end','case when e ? ''preco_site'' then x.preco_site else a.preco_site end, case when e ? ''nome_comercial_ml'' then nullif(btrim(x.nome_comercial_ml), '''') else a.nome_comercial_ml end');
novo := replace(novo,'is_vela_numerica boolean, preco_site numeric)','is_vela_numerica boolean, preco_site numeric, nome_comercial_ml text)');
novo := replace(novo,'preco_site = excluded.preco_site,','preco_site = excluded.preco_site, nome_comercial_ml = excluded.nome_comercial_ml,');
IF novo=original THEN RAISE EXCEPTION 'Nome Meli não incorporado ao espelho'; END IF;
EXECUTE novo;
END $migration$;
COMMENT ON COLUMN public.sncf_produtos.nome_comercial_ml IS 'Nome comercial Meli opcional, máximo 60 caracteres; enviado pelo FOP quando presente, ausente preserva o espelho.';