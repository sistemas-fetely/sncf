SET LOCAL lock_timeout = '3s';
-- TAG-BONIFICADO-POR-NATUREZA (10/12/2026, Flávio opção 1)
ALTER TABLE public.motivos_concessao ADD COLUMN IF NOT EXISTS natureza text;
UPDATE public.motivos_concessao SET natureza = CASE
  WHEN codigo IN ('brinde','amostra','cortesia_comercial') THEN 'marketing'
  WHEN codigo IN ('extravio_transporte','avaria_transporte','erro_expedicao','avaria_produto') THEN 'garantia'
  WHEN codigo = 'erro_cadastro_produto' THEN 'erro_interno' END
 WHERE natureza IS NULL;
ALTER TABLE public.motivos_concessao ALTER COLUMN natureza SET NOT NULL;
ALTER TABLE public.motivos_concessao ADD CONSTRAINT motivos_concessao_natureza_chk CHECK (natureza IN ('marketing','garantia','erro_interno'));

-- Uma chamada por lista. Volta só pedido bonificado (natureza da operação 'bonificacao' ou concessão registrada);
-- natureza/motivo = motivo de maior custo somado; sem concessão → null (tag neutra).
CREATE OR REPLACE FUNCTION public.fn_bonificacao_natureza_pedidos(p_ids uuid[])
RETURNS TABLE (pedido_id uuid, natureza text, motivo_nome text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH mot AS (
    SELECT DISTINCT ON (c.pedido_id) c.pedido_id, m.natureza, m.nome
      FROM concessao_ocorrencia c JOIN motivos_concessao m ON m.id = c.motivo_id
     WHERE c.pedido_id = ANY(p_ids)
     GROUP BY c.pedido_id, m.id, m.natureza, m.nome
     ORDER BY c.pedido_id, sum(coalesce(c.custo_total, c.valor_bonificado, 0)) DESC, m.nome
  )
  SELECT p.id, mot.natureza, mot.nome
    FROM pedidos p
    LEFT JOIN naturezas_operacao n ON n.id = p.natureza_operacao_id
    LEFT JOIN mot ON mot.pedido_id = p.id
   WHERE p.id = ANY(p_ids) AND (n.codigo = 'bonificacao' OR mot.pedido_id IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.fn_bonificacao_natureza_pedidos(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_bonificacao_natureza_pedidos(uuid[]) TO authenticated, service_role;