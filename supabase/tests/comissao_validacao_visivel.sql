-- Somente leitura: filtro/data da fila e registro/cache do Dash.
SELECT 'fila filtra pendentes e usa criado_em::date' AS teste,
  1 / CASE WHEN
    pg_get_viewdef('public.vw_fila_comissao_validacao'::regclass, true)
      LIKE '%status = ''aguardando_validacao''%'
    AND pg_get_viewdef('public.vw_fila_comissao_validacao'::regclass, true)
      LIKE '%criado_em::date AS desde%'
    AND NOT EXISTS (
      (SELECT apuracao_id, desde FROM public.vw_fila_comissao_validacao
       EXCEPT SELECT id, criado_em::date FROM public.comissao_apuracao WHERE status='aguardando_validacao')
      UNION ALL
      (SELECT id, criado_em::date FROM public.comissao_apuracao WHERE status='aguardando_validacao'
       EXCEPT SELECT apuracao_id, desde FROM public.vw_fila_comissao_validacao)
    ) THEN 1 ELSE 0 END AS passou;

SELECT 'fila invoker e cache autenticado sem requisito de departamento' AS teste,
  1 / CASE WHEN EXISTS (
    SELECT 1 FROM pg_class WHERE oid='public.vw_fila_comissao_validacao'::regclass
      AND reloptions @> ARRAY['security_invoker=true']
  ) AND EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='filas_contagem_cache'
      AND roles @> ARRAY['authenticated']::name[] AND qual='true'
  ) AND EXISTS (
    SELECT 1 FROM public.tarefas_filas f JOIN public.filas_contagem_cache c USING (chave)
    WHERE f.chave='comissao_validacao_comercial' AND f.ativo AND f.estado='pronta'
      AND f.departamento_id='7a2db29d-c7ae-4a9d-81b0-48789dea0e84'
      AND f.fonte_contagem='vw_fila_comissao_validacao' AND f.coluna_entrada='desde'
      AND f.rota='/comercial/comissoes?aba=apurar' AND f.severidade='alta'
      AND c.rota=f.rota AND c.erro IS NULL
  ) THEN 1 ELSE 0 END AS passou;