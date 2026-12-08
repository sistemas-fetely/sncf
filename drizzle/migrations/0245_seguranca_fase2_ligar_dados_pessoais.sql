DO $mig$
DECLARE
  tabs text[] := ARRAY['shopify_pedidos','shopify_eventos_raw','shopify_webhook_log','tiktok_pedido','wns_pedidos','ged_documentos','ged_pastas'];
  bkts text[] := ARRAY['ged'];
  t text; b text; v text; p record; papeis text; nome text; cond text; verbos text[];
  n_drop int := 0; n_new int := 0; n_fechado int := 0;
BEGIN
  PERFORM set_config('lock_timeout', '15s', true);

  UPDATE public.seguranca_mapa_proposta
     SET decisao_flavio = CASE
           WHEN objeto IN ('fn_trg_pedido_coerencia','fn_b2c_fila_sinal','fn_ged_pasta_check_no_loop') THEN 'aprovado'
           WHEN recomendacao = 'saida_b' THEN 'adiado'
           ELSE 'aprovado' END,
         revisado_em = now()
   WHERE area = 'dados_pessoais';

  EXECUTE format($q$CREATE TABLE public.backup_politicas_seg_dp_20261207 AS
    SELECT now() AS feito_em, schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
      FROM pg_policies
     WHERE (schemaname = 'public' AND tablename = ANY (%L::text[]))
        OR (schemaname = 'storage' AND tablename = 'objects' AND (coalesce(qual,'') || coalesce(with_check,'')) LIKE '%%''ged''%%')$q$, tabs);
  EXECUTE 'ALTER TABLE public.backup_politicas_seg_dp_20261207 ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON public.backup_politicas_seg_dp_20261207 FROM anon, authenticated';

  EXECUTE 'ALTER FUNCTION public.fn_trg_pedido_coerencia() SECURITY DEFINER';
  EXECUTE 'ALTER FUNCTION public.fn_trg_pedido_coerencia() SET search_path = public';
  EXECUTE 'ALTER FUNCTION public.fn_b2c_fila_sinal() SECURITY DEFINER';
  EXECUTE 'ALTER FUNCTION public.fn_b2c_fila_sinal() SET search_path = public';
  EXECUTE 'ALTER FUNCTION public.fn_ged_pasta_check_no_loop() SECURITY DEFINER';
  EXECUTE 'ALTER FUNCTION public.fn_ged_pasta_check_no_loop() SET search_path = public';

  INSERT INTO public.leitura_tabela_tela (tabela, tela_slug, observacao)
  SELECT DISTINCT objeto, tela_slug, 'seg-dp 07/12/2026 (proposta aprovada)'
    FROM public.seguranca_mapa_proposta
   WHERE area = 'dados_pessoais' AND tipo = 'tabela' AND acao = 'ler'
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT (tabela, tela_slug) DO NOTHING;
  INSERT INTO public.leitura_tabela_tela (tabela, tela_slug, observacao)
  SELECT DISTINCT e.objeto, e.tela_slug, 'seg-dp 07/12/2026 (tela que grava também lê)'
    FROM public.seguranca_mapa_proposta e
   WHERE e.area = 'dados_pessoais' AND e.tipo = 'tabela' AND e.acao IN ('criar','editar','apagar')
     AND e.recomendacao = 'mapear' AND e.decisao_flavio = 'aprovado' AND e.tela_slug IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.seguranca_mapa_proposta l WHERE l.area = 'dados_pessoais' AND l.tipo = 'tabela'
                   AND l.objeto = e.objeto AND l.acao = 'ler' AND l.recomendacao = 'mapear')
  ON CONFLICT (tabela, tela_slug) DO NOTHING;
  INSERT INTO public.escrita_tabela_tela (tabela, tela_slug, acao)
  SELECT DISTINCT objeto, tela_slug, acao
    FROM public.seguranca_mapa_proposta
   WHERE area = 'dados_pessoais' AND tipo = 'tabela' AND acao IN ('criar','editar','apagar')
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT DO NOTHING;
  INSERT INTO public.storage_bucket_tela (bucket, tela_slug, acao)
  SELECT DISTINCT objeto, tela_slug, acao
    FROM public.seguranca_mapa_proposta
   WHERE area = 'dados_pessoais' AND tipo = 'bucket'
     AND recomendacao = 'mapear' AND decisao_flavio = 'aprovado' AND tela_slug IS NOT NULL
  ON CONFLICT DO NOTHING;
  INSERT INTO public.storage_bucket_tela (bucket, tela_slug, acao)
  SELECT DISTINCT e.objeto, e.tela_slug, 'ler'
    FROM public.seguranca_mapa_proposta e
   WHERE e.area = 'dados_pessoais' AND e.tipo = 'bucket' AND e.acao IN ('criar','editar','apagar')
     AND e.recomendacao = 'mapear' AND e.decisao_flavio = 'aprovado' AND e.tela_slug IS NOT NULL
  ON CONFLICT DO NOTHING;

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
        IF EXISTS (SELECT 1 FROM public.seguranca_mapa_proposta WHERE area = 'dados_pessoais' AND tipo = 'tabela'
                     AND objeto = t AND acao = v AND recomendacao = 'so_servico' AND decisao_flavio = 'aprovado') THEN
          n_fechado := n_fechado + 1;
          CONTINUE;
        END IF;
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
        IF EXISTS (SELECT 1 FROM public.seguranca_mapa_proposta WHERE area = 'dados_pessoais' AND tipo = 'bucket'
                     AND objeto = b AND acao = v AND recomendacao = 'so_servico' AND decisao_flavio = 'aprovado') THEN
          n_fechado := n_fechado + 1;
          CONTINUE;
        END IF;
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

  RAISE NOTICE 'SEG-DP: regras trocadas=% criadas=% verbos fechados=%', n_drop, n_new, n_fechado;
END
$mig$;