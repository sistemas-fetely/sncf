-- ============================================================================
-- FASE 1 — LIGAR a área pagamentos/financeiro.  PRONTO, NÃO EXECUTADO.
-- Lê as decisões do Flávio em seguranca_mapa_proposta (decisao_flavio):
--   'aprovado'  → a linha vale como proposta;  'recusado' → ignorada;
--   texto livre → trate à mão antes de rodar.
-- Rodar como migration (DDL-SEM-FILA: lock_timeout 3s; se der timeout, repetir depois).
-- ============================================================================
SET LOCAL lock_timeout = '3s';

-- 0. Trava de segurança: nada liga com proposta sem revisão.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.seguranca_mapa_proposta
             WHERE area = 'pagamentos_financeiro'
               AND recomendacao IN ('mapear','so_servico','manter_aberta','saida_b')
               AND decisao_flavio IS NULL) THEN
    RAISE EXCEPTION 'Há linhas da proposta sem decisao_flavio; revise antes de ligar.';
  END IF;
END $$;

-- 1. Saída (b) aprovada: o gatilho de histórico passa a gravar como dono.
--    Sem isto, editar o status de uma conta a pagar falha para quem não tem 'criar' em contas_pagar_historico.
ALTER FUNCTION public.registrar_historico_status() SECURITY DEFINER;
ALTER FUNCTION public.processar_itau_pagamentos SECURITY DEFINER; -- só se a linha foi aprovada; hoje sem uso

-- 2. Copiar as linhas aprovadas para os mapas vivos (é ISTO que liga a trava).
INSERT INTO public.leitura_tabela_tela (tabela, tela_slug, observacao)
SELECT DISTINCT objeto, tela_slug, 'fase1 financeiro (proposta ' || to_char(now(),'YYYY-MM-DD') || ')'
FROM public.seguranca_mapa_proposta
WHERE area='pagamentos_financeiro' AND tipo='tabela' AND acao='ler'
  AND recomendacao='mapear' AND decisao_flavio='aprovado' AND tela_slug IS NOT NULL
ON CONFLICT (tabela, tela_slug) DO NOTHING;

INSERT INTO public.escrita_tabela_tela (tabela, tela_slug, acao)
SELECT DISTINCT objeto, tela_slug, acao
FROM public.seguranca_mapa_proposta
WHERE area='pagamentos_financeiro' AND tipo='tabela' AND acao IN ('criar','editar','apagar')
  AND recomendacao='mapear' AND decisao_flavio='aprovado' AND tela_slug IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.storage_bucket_tela (bucket, tela_slug, acao)
SELECT DISTINCT objeto, tela_slug, acao
FROM public.seguranca_mapa_proposta
WHERE area='pagamentos_financeiro' AND tipo='bucket'
  AND recomendacao='mapear' AND decisao_flavio='aprovado' AND tela_slug IS NOT NULL
ON CONFLICT DO NOTHING;

-- 3. Tabelas: trocar as políticas 'true' por pode_ler_tabela / pode_escrever_tabela.
--    Só derruba políticas cuja condição é literalmente true; as por ação/super_admin ficam.
--    Verbo com 'so_servico' aprovado não ganha política → authenticated não faz; service_role e
--    funções SECURITY DEFINER continuam.  'manter_aberta' mantém SELECT true.
DO $$
DECLARE
  t text; v text; cmd text; p record; aberta boolean; tem_mapa boolean; tem_select boolean;
  tabelas text[] := ARRAY['conta_cliente_alocacao','contas_pagar_documentos','contas_pagar_historico','contas_pagar_itens',
    'evento_titulo','extrato_importacoes','fatura_cartao_lancamentos','fatura_frete_lancamentos','faturas_cartao','faturas_frete',
    'importacao_fonte_conta','planilha_fatura_vinculo','regras_classificacao_extrato','regras_pagamento_pedido',
    'regua_cobranca_acoes_log','remessas_safra','safra_motivos_rejeicao','safra_ocorrencias_retorno','safrapay_link_pagamento',
    'safrapay_liquidacao','safrapay_venda','shopify_pagamento_ref','titulo_instrumento_log','titulo_movimentacao_rateio',
    'xpm_cobranca','xpm_fatura','xpm_fatura_detalhe','xpm_fatura_linha'];
BEGIN
  FOREACH t IN ARRAY tabelas LOOP
    FOR p IN SELECT policyname, cmd AS c FROM pg_policies
             WHERE schemaname='public' AND tablename=t
               AND (coalesce(qual,'true')='true' AND coalesce(with_check,'true')='true') LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;

    -- leitura
    SELECT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND cmd IN ('SELECT','ALL')) INTO tem_select;
    aberta := EXISTS (SELECT 1 FROM seguranca_mapa_proposta WHERE objeto=t AND tipo='tabela' AND acao='ler'
                      AND recomendacao='manter_aberta' AND decisao_flavio='aprovado');
    IF NOT tem_select THEN
      IF aberta THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', t||'_ler_aberta', t);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT public.pode_ler_tabela(%L)))', t||'_ler_por_tela', t, t);
      END IF;
    END IF;

    -- escrita, verbo a verbo
    FOREACH v IN ARRAY ARRAY['criar','editar','apagar'] LOOP
      tem_mapa := EXISTS (SELECT 1 FROM escrita_tabela_tela e WHERE e.tabela=t AND e.acao=v);
      CONTINUE WHEN NOT tem_mapa;  -- sem tela aprovada: nenhum authenticated escreve
      cmd := CASE v WHEN 'criar' THEN 'INSERT' WHEN 'editar' THEN 'UPDATE' ELSE 'DELETE' END;
      IF v='criar' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT public.pode_escrever_tabela(%L,%L)))', t||'_criar_por_tela', t, t, v);
      ELSIF v='editar' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT public.pode_escrever_tabela(%L,%L))) WITH CHECK ((SELECT public.pode_escrever_tabela(%L,%L)))', t||'_editar_por_tela', t, t, v, t, v);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT public.pode_escrever_tabela(%L,%L)))', t||'_apagar_por_tela', t, t, v);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 4. Buckets: trocar as políticas "só bucket_id" por pode_usar_bucket.
--    'contabil' e a escrita de 'pacotes-contador' ficam como estão (já travados por pasta / super_admin).
DO $$
DECLARE
  b text; v text; p record; tem_mapa boolean;
  buckets text[] := ARRAY['comprovantes-pagamento','financeiro-docs','faturas-cartao','faturas-frete','xpm-faturas','ofx-stage',
    'pacotes-contador','comissao-documento-fiscal','consignado-acertos','documentos-despesa','comprovantes-reembolso'];
BEGIN
  FOREACH b IN ARRAY buckets LOOP
    FOR p IN SELECT policyname, cmd FROM pg_policies
             WHERE schemaname='storage' AND tablename='objects'
               AND (coalesce(qual,'')||' '||coalesce(with_check,'')) LIKE '%''' || b || '''%'
               AND (coalesce(qual,'')||coalesce(with_check,'')) !~ '(super_admin|has_role|pode_|usuario_tem_acao)'
               AND NOT (b='pacotes-contador' AND cmd <> 'SELECT') LOOP
      EXECUTE format('DROP POLICY %I ON storage.objects', p.policyname);
    END LOOP;
    FOREACH v IN ARRAY ARRAY['ler','criar','editar','apagar'] LOOP
      CONTINUE WHEN b='pacotes-contador' AND v<>'ler';
      tem_mapa := EXISTS (SELECT 1 FROM storage_bucket_tela s WHERE s.bucket=b AND s.acao=v);
      CONTINUE WHEN NOT tem_mapa;
      IF v='ler' THEN
        EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated USING (bucket_id=%L AND (SELECT public.pode_usar_bucket(%L,%L)))', b||'_ler_por_tela', b, b, v);
      ELSIF v='criar' THEN
        EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id=%L AND (SELECT public.pode_usar_bucket(%L,%L)))', b||'_criar_por_tela', b, b, v);
      ELSIF v='editar' THEN
        EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated USING (bucket_id=%L AND (SELECT public.pode_usar_bucket(%L,%L))) WITH CHECK (bucket_id=%L AND (SELECT public.pode_usar_bucket(%L,%L)))', b||'_editar_por_tela', b, b, v, b, b, v);
      ELSE
        EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated USING (bucket_id=%L AND (SELECT public.pode_usar_bucket(%L,%L)))', b||'_apagar_por_tela', b, b, v);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- 5. Carimbo de revisão.
UPDATE public.seguranca_mapa_proposta SET revisado_em = now()
WHERE area='pagamentos_financeiro' AND decisao_flavio IS NOT NULL AND revisado_em IS NULL;
