DO $mig$
DECLARE
  tabs text[] := ARRAY['conta_cliente_alocacao','contas_pagar_documentos','contas_pagar_historico','contas_pagar_itens',
    'evento_titulo','extrato_importacoes','fatura_cartao_lancamentos','fatura_frete_lancamentos','faturas_cartao','faturas_frete',
    'importacao_fonte_conta','planilha_fatura_vinculo','regras_classificacao_extrato','regras_pagamento_pedido',
    'regua_cobranca_acoes_log','remessas_safra','safra_motivos_rejeicao','safra_ocorrencias_retorno','safrapay_link_pagamento',
    'safrapay_liquidacao','safrapay_venda','shopify_pagamento_ref','titulo_instrumento_log','titulo_movimentacao_rateio',
    'xpm_cobranca','xpm_fatura','xpm_fatura_detalhe','xpm_fatura_linha'];
  bkts text[] := ARRAY['comprovantes-pagamento','financeiro-docs','faturas-cartao','faturas-frete','xpm-faturas','ofx-stage',
    'pacotes-contador','comissao-documento-fiscal','consignado-acertos','documentos-despesa','comprovantes-reembolso'];
  t text; b text; v text; p record; papeis text; nome text; cond text; verbos text[];
  n_drop int := 0; n_new int := 0; n_leit int; n_esc int; n_bkt int;
BEGIN
  PERFORM set_config('lock_timeout', '15s', true);

  -- 1. Decisões do Flávio (07/12/2026)
  UPDATE public.seguranca_mapa_proposta
     SET tela_slug = 'tela.fin_controladoria', confianca = 'alta',
         observacao = coalesce(observacao || ' ', '') || 'Rota /admin/parametros sem tela: decidido tela.fin_controladoria (Flávio 07/12/2026).'
   WHERE objeto = 'importacao_fonte_conta' AND tela_slug IS NULL;
  UPDATE public.seguranca_mapa_proposta
     SET decisao_flavio = CASE
           WHEN recomendacao = 'so_servico' THEN 'adiado'
           WHEN recomendacao = 'saida_b' AND objeto <> 'registrar_historico_status' THEN 'adiado'
           ELSE 'aprovado' END,
         revisado_em = now()
   WHERE area = 'pagamentos_financeiro';

  -- 2. Cópia das regras atuais (para voltar)
  EXECUTE format($q$CREATE TABLE public.backup_politicas_seg_fin_20261207 AS
    SELECT now() AS feito_em, schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
      FROM pg_policies
     WHERE (schemaname = 'public' AND tablename = ANY (%L::text[]))
        OR (schemaname = 'storage' AND tablename = 'objects'
            AND (coalesce(qual,'') || coalesce(with_check,'')) ~ %L)$q$,
    tabs, '(' || array_to_string(bkts, '|') || ')');
  EXECUTE 'ALTER TABLE public.backup_politicas_seg_fin_20261207 ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON public.backup_politicas_seg_fin_20261207 FROM anon, authenticated';

  -- 3. Gatilho de histórico de contas a pagar grava como sistema
  EXECUTE 'ALTER FUNCTION public.registrar_historico_status() SECURITY DEFINER';
  EXECUTE 'ALTER FUNCTION public.registrar_historico_status() SET search_path = public';

  -- 4. Quem VÊ a tela grava nela
  EXECUTE $f$CREATE OR REPLACE FUNCTION public.pode_escrever_tabela(p_tabela text, p_acao text, p_user uuid DEFAULT auth.uid())
    RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE SECURITY DEFINER SET search_path = public AS $b$
      SELECT has_role(p_user, 'super_admin'::app_role)
          OR NOT EXISTS (SELECT 1 FROM escrita_tabela_tela e WHERE e.tabela = p_tabela AND e.acao = p_acao)
          OR EXISTS (SELECT 1 FROM escrita_tabela_tela e
                       JOIN vw_concessao_viva c ON c.slug = e.tela_slug AND c.user_id = p_user AND c.pode_ver
                      WHERE e.tabela = p_tabela AND e.acao = p_acao);
    $b$$f$;
  EXECUTE $f$CREATE OR REPLACE FUNCTION public.pode_usar_bucket(p_bucket text, p_acao text, p_user uuid DEFAULT auth.uid())
    RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE SECURITY DEFINER SET search_path = public AS $b$
      SELECT has_role(p_user, 'super_admin'::app_role)
          OR NOT EXISTS (SELECT 1 FROM storage_bucket_tela s WHERE s.bucket = p_bucket AND s.acao = p_acao)
          OR EXISTS (SELECT 1 FROM storage_bucket_tela s
                       JOIN vw_concessao_viva c ON c.slug = s.tela_slug AND c.user_id = p_user AND c.pode_ver
                      WHERE s.bucket = p_bucket AND s.acao = p_acao);
    $b$$f$;

  -- 5. Mapas vivos
  INSERT INTO public.leitura_tabela_tela (tabela, tela_slug, observacao)
  SELECT DISTINCT objeto, tela_slug, 'seg-fin 07/12/2026 (proposta aprovada)'
    FROM public.seguranca_mapa_proposta
   WHERE area = 'pagamentos_financeiro' AND tipo = 'tabela' AND acao = 'ler'
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT (tabela, tela_slug) DO NOTHING;
  INSERT INTO public.escrita_tabela_tela (tabela, tela_slug, acao)
  SELECT DISTINCT objeto, tela_slug, acao
    FROM public.seguranca_mapa_proposta
   WHERE area = 'pagamentos_financeiro' AND tipo = 'tabela' AND acao IN ('criar','editar','apagar')
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT DO NOTHING;
  INSERT INTO public.storage_bucket_tela (bucket, tela_slug, acao)
  SELECT DISTINCT objeto, tela_slug, acao
    FROM public.seguranca_mapa_proposta
   WHERE area = 'pagamentos_financeiro' AND tipo = 'bucket'
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT DO NOTHING;

  -- 6. Tabelas: cada regra "true" vira a mesma regra passando pelo mapa (sem mapa = segue aberta)
  FOREACH t IN ARRAY tabs LOOP
    FOR p IN SELECT policyname, cmd, roles FROM pg_policies
              WHERE schemaname = 'public' AND tablename = t
                AND coalesce(qual,'true') = 'true' AND coalesce(with_check,'true') = 'true' LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
      n_drop := n_drop + 1;
      papeis := (SELECT string_agg(quote_ident(r), ',') FROM unnest(p.roles) r);
      verbos := CASE p.cmd WHEN 'ALL' THEN ARRAY['ler','criar','editar','apagar'] WHEN 'SELECT' THEN ARRAY['ler']
                 WHEN 'INSERT' THEN ARRAY['criar'] WHEN 'UPDATE' THEN ARRAY['editar'] ELSE ARRAY['apagar'] END;
      FOREACH v IN ARRAY verbos LOOP
        nome := left(t, 45) || '_seg_' || v;
        CONTINUE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = nome);
        IF v = 'ler' THEN
          CONTINUE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t
                                   AND cmd IN ('SELECT','ALL')
                                   AND NOT (coalesce(qual,'true') = 'true' AND coalesce(with_check,'true') = 'true'));
          EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO %s USING ((SELECT public.pode_ler_tabela(%L)))', nome, t, papeis, t);
        ELSIF v = 'criar' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO %s WITH CHECK ((SELECT public.pode_escrever_tabela(%L,%L)))', nome, t, papeis, t, v);
        ELSIF v = 'editar' THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO %s USING ((SELECT public.pode_escrever_tabela(%L,%L))) WITH CHECK ((SELECT public.pode_escrever_tabela(%L,%L)))', nome, t, papeis, t, v, t, v);
        ELSE
          EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO %s USING ((SELECT public.pode_escrever_tabela(%L,%L)))', nome, t, papeis, t, v);
        END IF;
        n_new := n_new + 1;
      END LOOP;
    END LOOP;
  END LOOP;

  -- 7. Pastas de arquivo: regra que só olha o bucket ganha o filtro pode_usar_bucket (as de super_admin ficam)
  FOREACH b IN ARRAY bkts LOOP
    FOR p IN SELECT policyname, cmd, roles, qual, with_check FROM pg_policies
              WHERE schemaname = 'storage' AND tablename = 'objects'
                AND (coalesce(qual,'') || ' ' || coalesce(with_check,'')) LIKE '%''' || b || '''%'
                AND (coalesce(qual,'') || coalesce(with_check,'')) !~ '(has_role|user_roles|pode_|usuario_tem_acao|auth\.uid|owner)' LOOP
      EXECUTE format('DROP POLICY %I ON storage.objects', p.policyname);
      n_drop := n_drop + 1;
      papeis := (SELECT string_agg(quote_ident(r), ',') FROM unnest(p.roles) r);
      verbos := CASE p.cmd WHEN 'ALL' THEN ARRAY['ler','criar','editar','apagar'] WHEN 'SELECT' THEN ARRAY['ler']
                 WHEN 'INSERT' THEN ARRAY['criar'] WHEN 'UPDATE' THEN ARRAY['editar'] ELSE ARRAY['apagar'] END;
      FOREACH v IN ARRAY verbos LOOP
        nome := left(b, 40) || '_seg_' || v;
        CONTINUE WHEN EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = nome);
        cond := coalesce(CASE WHEN v = 'criar' THEN p.with_check ELSE p.qual END, p.qual, p.with_check);
        IF v = 'ler' THEN
          EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO %s USING ((%s) AND (SELECT public.pode_usar_bucket(%L,%L)))', nome, papeis, cond, b, v);
        ELSIF v = 'criar' THEN
          EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO %s WITH CHECK ((%s) AND (SELECT public.pode_usar_bucket(%L,%L)))', nome, papeis, cond, b, v);
        ELSIF v = 'editar' THEN
          EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO %s USING ((%s) AND (SELECT public.pode_usar_bucket(%L,%L))) WITH CHECK ((%s) AND (SELECT public.pode_usar_bucket(%L,%L)))', nome, papeis, cond, b, v, cond, b, v);
        ELSE
          EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO %s USING ((%s) AND (SELECT public.pode_usar_bucket(%L,%L)))', nome, papeis, cond, b, v);
        END IF;
        n_new := n_new + 1;
      END LOOP;
    END LOOP;
  END LOOP;

  SELECT count(*) INTO n_leit FROM public.leitura_tabela_tela WHERE observacao LIKE 'seg-fin 07/12/2026%';
  SELECT count(*) INTO n_esc FROM public.escrita_tabela_tela;
  SELECT count(*) INTO n_bkt FROM public.storage_bucket_tela;
  RAISE NOTICE 'SEG-FIN: regras trocadas=% criadas=% leitura=% escrita=% pastas=%', n_drop, n_new, n_leit, n_esc, n_bkt;
END
$mig$;