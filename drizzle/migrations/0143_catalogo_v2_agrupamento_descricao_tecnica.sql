SET LOCAL lock_timeout = '3s';
ALTER TABLE public.sncf_produtos ADD COLUMN IF NOT EXISTS agrupamento_meli boolean, ADD COLUMN IF NOT EXISTS descricao_tecnica text;
COMMENT ON COLUMN public.sncf_produtos.agrupamento_meli IS 'Agrupamento Meli da planilha do catálogo: true agrupa com outros Sim de mesmo nome_comercial_ml; false anúncio individual; null = inferência por título. Só SNCF (porta_escrita sncf).';
COMMENT ON COLUMN public.sncf_produtos.descricao_tecnica IS 'Descrição técnica da planilha do catálogo; hoje usada só no ML. Só SNCF (porta_escrita sncf); nunca enviada a FOP/Bling/Shopify.';

INSERT INTO public.produto_ficha_nascimento (campo,bloco,rotulo,descricao,dono,onde_resolver,porta_escrita,importavel_planilha,obrigatorio,conta_como_furo,contexto_planilha,ordem,regra_formato,regra_parametro)
SELECT 'nome_comercial_ml',bloco,'Nome comercial Meli (60 caracteres)','Título opcional para anúncio no Mercado Livre. Máximo 60 caracteres; vazio na planilha não altera o valor.',dono,onde_resolver,porta_escrita,true,false,false,false,51,'tamanho_max','{"n":60}'::jsonb
FROM public.produto_ficha_nascimento WHERE campo='nome_comercial'
ON CONFLICT (campo) DO NOTHING;
INSERT INTO public.produto_ficha_nascimento (campo,bloco,rotulo,descricao,dono,onde_resolver,porta_escrita,importavel_planilha,obrigatorio,conta_como_furo,contexto_planilha,ordem)
VALUES
 ('agrupamento_meli','comercial','Agrupamento Meli','Sim agrupa no ML com outros Sim de mesmo Nome Comercial Meli; Não fica individual. Gravado só no SNCF.','fetely','SNCF','sncf',true,false,false,false,52),
 ('descricao_tecnica','comercial','Descrição técnica','Bloco "Informações técnicas" do anúncio ML. Gravado só no SNCF; não vai a FOP, Bling ou Shopify.','fetely','SNCF','sncf',true,false,false,false,53)
ON CONFLICT (campo) DO NOTHING;

DO $chk$ BEGIN
  IF pg_get_functiondef('public.fn_upsert_catalogo(jsonb)'::regprocedure) ~ '(agrupamento_meli|descricao_tecnica)' THEN
    RAISE EXCEPTION 'Espelho FOP não pode escrever campos locais do SNCF';
  END IF;
END $chk$;

CREATE OR REPLACE FUNCTION public.fn_catalogo_aplicar_locais(p_ids uuid[], p_ator uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $function$
DECLARE
  m catalogo_planilha_mudanca; f produto_ficha_nascimento; ultima uuid; tipo_col text; antes jsonb; txt text;
  n int := 0; resultados jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'Somente serviço.'; END IF;
  IF p_ator IS NULL THEN RAISE EXCEPTION 'Autor obrigatório.'; END IF;
  IF coalesce(cardinality(p_ids), 0) = 0 OR cardinality(p_ids) > 5000 THEN RAISE EXCEPTION 'Seleção inválida.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('catalogo_planilha'));
  SELECT id INTO ultima FROM catalogo_planilha_leitura WHERE ambiente = 'oficial' AND status IN ('comparada','aplicada_parcial','aplicada') ORDER BY lida_em DESC LIMIT 1;
  FOR m IN SELECT * FROM catalogo_planilha_mudanca WHERE id = ANY(p_ids) ORDER BY cod_cadastro, campo FOR UPDATE LOOP
    BEGIN
      IF m.leitura_id <> ultima OR m.dono <> 'produto' OR m.tipo NOT IN ('mudanca','conflito') OR m.status <> 'pendente' THEN
        RAISE EXCEPTION 'Mudança não está pendente na última leitura.';
      END IF;
      SELECT * INTO f FROM produto_ficha_nascimento WHERE campo = m.campo AND porta_escrita = 'sncf' AND importavel_planilha;
      IF NOT FOUND THEN RAISE EXCEPTION 'Campo % não é gravado no SNCF pela planilha.', m.campo; END IF;
      SELECT format_type(a.atttypid, a.atttypmod) INTO tipo_col FROM pg_attribute a
       WHERE a.attrelid = 'public.sncf_produtos'::regclass AND a.attname = m.campo AND NOT a.attisdropped;
      IF tipo_col IS NULL THEN RAISE EXCEPTION 'Coluna % inexistente em sncf_produtos.', m.campo; END IF;
      txt := m.valor_planilha #>> '{}';
      IF txt IS NULL THEN RAISE EXCEPTION 'Valor vazio não é aplicado.'; END IF;
      IF tipo_col = 'boolean' AND txt NOT IN ('true','false') THEN RAISE EXCEPTION 'Valor Sim/Não inválido: %.', txt; END IF;
      SELECT to_jsonb(p) -> m.campo INTO STRICT antes FROM sncf_produtos p WHERE p.cod_cadastro = m.cod_cadastro;
      EXECUTE format('UPDATE public.sncf_produtos SET %I = $1::%s WHERE cod_cadastro = $2', m.campo, tipo_col) USING txt, m.cod_cadastro;
      UPDATE catalogo_planilha_mudanca SET status = CASE WHEN m.tipo = 'conflito' THEN 'resolvida' ELSE 'aplicada' END,
        escolha = 'planilha', erro = NULL, resolvido_por = p_ator, resolvido_em = now() WHERE id = m.id;
      INSERT INTO catalogo_planilha_base(cod_cadastro, campo, valor, leitura_id) VALUES (m.cod_cadastro, m.campo, m.valor_planilha, m.leitura_id)
        ON CONFLICT (cod_cadastro, campo) DO UPDATE SET valor = excluded.valor, leitura_id = excluded.leitura_id, atualizado_em = now();
      INSERT INTO audit_log(user_id, acao, tabela, registro_id, dados_antes, dados_depois, justificativa)
        VALUES ((SELECT u.id FROM auth.users u WHERE u.id = p_ator), 'catalogo_planilha_aplicar', 'sncf_produtos', m.cod_cadastro,
          jsonb_build_object(m.campo, antes), jsonb_build_object(m.campo, m.valor_planilha), 'Leitura ' || m.leitura_id || ' / produto / SNCF');
      resultados := resultados || jsonb_build_array(jsonb_build_object('id', m.id, 'ok', true));
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE catalogo_planilha_mudanca SET erro = SQLERRM WHERE id = m.id AND status = 'pendente';
      resultados := resultados || jsonb_build_array(jsonb_build_object('id', m.id, 'ok', false, 'erro', SQLERRM));
    END;
  END LOOP;
  IF (SELECT count(*) FROM catalogo_planilha_mudanca WHERE id = ANY(p_ids)) <> cardinality(p_ids) THEN
    RAISE EXCEPTION 'Seleção contém ID inexistente ou repetido.';
  END IF;
  UPDATE catalogo_planilha_leitura SET status = CASE WHEN EXISTS (SELECT 1 FROM catalogo_planilha_mudanca WHERE leitura_id = ultima AND status = 'pendente') THEN 'aplicada_parcial' ELSE 'aplicada' END
   WHERE id = ultima AND n > 0;
  RETURN jsonb_build_object('ok', n = cardinality(p_ids), 'feitas', n, 'resultados', resultados);
END $function$;
REVOKE ALL ON FUNCTION public.fn_catalogo_aplicar_locais(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_catalogo_aplicar_locais(uuid[], uuid) TO service_role;