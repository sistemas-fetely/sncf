SET LOCAL lock_timeout = '3s';
INSERT INTO public.produto_ficha_nascimento
  (campo, bloco, dono, obrigatorio, ordem, descricao, conta_como_furo, rotulo, importavel_planilha, onde_resolver, porta_escrita, contexto_planilha, regra_formato, regra_parametro)
VALUES
  ('nome_comercial_ml','comercial','thomer',false,51,'Título opcional para anúncio no Mercado Livre. Máximo 60 caracteres; vazio na planilha não altera o valor. Gravado só no SNCF (o FOP não tem este campo).',false,'Nome comercial Meli (60 caracteres)',true,'FOP','sncf',false,'tamanho_max','{"n":60}'::jsonb),
  ('agrupamento_meli','comercial','fetely',false,52,'Sim agrupa no ML com outros Sim de mesmo Nome Comercial Meli; Não fica individual. Gravado só no SNCF.',false,'Agrupamento Meli',true,'SNCF','sncf',false,NULL,NULL),
  ('descricao_tecnica','comercial','fetely',false,53,'Bloco "Informações técnicas" do anúncio ML. Gravado só no SNCF; não vai a FOP, Bling ou Shopify.',false,'Descrição técnica',true,'SNCF','sncf',false,NULL,NULL)
ON CONFLICT (campo) DO UPDATE SET
  bloco = EXCLUDED.bloco, dono = EXCLUDED.dono, obrigatorio = EXCLUDED.obrigatorio, ordem = EXCLUDED.ordem,
  descricao = EXCLUDED.descricao, conta_como_furo = EXCLUDED.conta_como_furo, rotulo = EXCLUDED.rotulo,
  importavel_planilha = EXCLUDED.importavel_planilha, onde_resolver = EXCLUDED.onde_resolver,
  porta_escrita = EXCLUDED.porta_escrita, contexto_planilha = EXCLUDED.contexto_planilha,
  regra_formato = EXCLUDED.regra_formato, regra_parametro = EXCLUDED.regra_parametro;