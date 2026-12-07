SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.vw_integracao_saude WITH (security_invoker = true) AS
WITH base AS (
  SELECT l.sistema, l.status, l.detalhes, l.created_at,
         row_number() OVER (PARTITION BY l.sistema ORDER BY l.created_at DESC) AS rn
  FROM public.integracoes_sync_log l
  WHERE l.status <> 'executando'
), suc AS (
  SELECT sistema, max(created_at) AS ultimo_sucesso_em FROM base WHERE status = 'sucesso' GROUP BY sistema
), err AS (
  SELECT b.sistema, min(b.created_at) AS primeiro_erro, count(*)::int AS n
  FROM base b LEFT JOIN suc s USING (sistema)
  WHERE b.status = 'erro' AND (s.ultimo_sucesso_em IS NULL OR b.created_at > s.ultimo_sucesso_em)
  GROUP BY b.sistema
)
SELECT u.sistema,
       NULLIF(c.config->>'transportadora_id','')::uuid AS transportadora_id,
       u.created_at AS ultima_execucao_em,
       u.status AS ultimo_status,
       s.ultimo_sucesso_em,
       CASE WHEN u.status = 'sucesso' THEN NULL ELSE e.primeiro_erro END AS falhando_desde,
       CASE WHEN u.status = 'sucesso' THEN 0 ELSE COALESCE(e.n,0) END AS execucoes_com_erro_seguidas,
       u.detalhes AS ultimo_detalhe
FROM base u
LEFT JOIN suc s USING (sistema)
LEFT JOIN err e USING (sistema)
LEFT JOIN public.integracoes_config c ON c.sistema = u.sistema
WHERE u.rn = 1;
GRANT SELECT ON public.vw_integracao_saude TO authenticated;