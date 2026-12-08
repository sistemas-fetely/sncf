SET LOCAL lock_timeout = '3s';

CREATE TABLE public.bling_card_codigo_excecao (
  codigo text PRIMARY KEY,
  motivo text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.bling_card_codigo_excecao TO authenticated;
GRANT ALL ON public.bling_card_codigo_excecao TO service_role;
ALTER TABLE public.bling_card_codigo_excecao ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.bling_card_codigo_excecao FOR SELECT TO authenticated USING (true);
INSERT INTO public.bling_card_codigo_excecao (codigo, motivo) VALUES
 ('FER001','Ferramenta/insumo fora do catálogo'),('FER002','Ferramenta/insumo fora do catálogo'),('FER003','Ferramenta/insumo fora do catálogo'),
 ('INS0001','Insumo fora do catálogo'),('INS002','Insumo fora do catálogo'),('Complemento ICMS','Item fiscal de complemento');

CREATE TABLE public.bling_card_fora_codigo_checagem (
  id bigserial PRIMARY KEY,
  checado_em timestamptz NOT NULL DEFAULT now(),
  desde timestamptz,
  novos jsonb NOT NULL DEFAULT '[]'::jsonb,
  notificados integer NOT NULL DEFAULT 0
);
GRANT SELECT ON public.bling_card_fora_codigo_checagem TO authenticated;
GRANT ALL ON public.bling_card_fora_codigo_checagem TO service_role;
ALTER TABLE public.bling_card_fora_codigo_checagem ENABLE ROW LEVEL SECURITY;
CREATE POLICY "leitura autenticada" ON public.bling_card_fora_codigo_checagem FOR SELECT TO authenticated USING (true);
-- Ponto de partida: o que já existe hoje não vira alerta.
INSERT INTO public.bling_card_fora_codigo_checagem (desde, novos) VALUES (NULL, '[]'::jsonb);

CREATE OR REPLACE VIEW public.vw_bling_card_fora_do_codigo WITH (security_invoker = true) AS
SELECT pb.id, pb.bling_id, pb.codigo, pb.nome, pb.created_at AS nascido_em,
  CASE
    WHEN EXISTS (SELECT 1 FROM sncf_produtos s WHERE upper(btrim(s.sku)) = upper(btrim(pb.codigo))) THEN 'duplicado_sku_interno'
    WHEN EXISTS (SELECT 1 FROM produto_kit k WHERE upper(btrim(k.sku)) = upper(btrim(pb.codigo))) THEN 'kit'
    WHEN EXISTS (SELECT 1 FROM bling_card_codigo_excecao e WHERE upper(btrim(e.codigo)) = upper(btrim(pb.codigo))) THEN 'nao_catalogo'
    ELSE 'desconhecido'
  END AS classe
FROM produtos pb
WHERE pb.ativo
  AND NOT EXISTS (SELECT 1 FROM sncf_produtos s WHERE upper(btrim(s.codigo_externo)) = upper(btrim(pb.codigo)));
GRANT SELECT ON public.vw_bling_card_fora_do_codigo TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_bling_card_fora_codigo_alertar(p_desde timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_desde timestamptz; v_novos jsonb; v_n integer := 0; v_corpo text;
BEGIN
  v_desde := coalesce(p_desde, (SELECT max(checado_em) FROM bling_card_fora_codigo_checagem), now() - interval '1 day');
  SELECT coalesce(jsonb_agg(jsonb_build_object('codigo', codigo, 'bling_id', bling_id, 'nome', nome, 'classe', classe, 'nascido_em', nascido_em) ORDER BY nascido_em), '[]'::jsonb)
    INTO v_novos FROM vw_bling_card_fora_do_codigo
   WHERE classe IN ('duplicado_sku_interno','desconhecido') AND nascido_em >= v_desde;
  IF jsonb_array_length(v_novos) > 0 THEN
    SELECT string_agg(format('%s · Bling %s · %s · %s (%s)', e->>'codigo', e->>'bling_id', coalesce(e->>'nome',''),
             to_char((e->>'nascido_em')::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI'),
             CASE e->>'classe' WHEN 'duplicado_sku_interno' THEN 'SKU interno' ELSE 'desconhecido' END), E'\n')
      INTO v_corpo FROM jsonb_array_elements(v_novos) e;
    v_n := fn_notificar_permissao('acao.produto_corrigir_externo', 'bling_card_fora_do_codigo',
      format('%s card(s) novo(s) no Bling fora do código de cadastro', jsonb_array_length(v_novos)),
      v_corpo, '/vendas/produto/conciliacao?canal=Bling');
  END IF;
  INSERT INTO bling_card_fora_codigo_checagem (desde, novos, notificados) VALUES (v_desde, v_novos, v_n);
  RETURN jsonb_build_object('desde', v_desde, 'novos', v_novos, 'notificados', v_n);
END $f$;
REVOKE EXECUTE ON FUNCTION public.fn_bling_card_fora_codigo_alertar(timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_bling_card_fora_codigo_alertar(timestamptz) TO service_role;