SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_embalagem_calcular(
  pac_g numeric, pac_p numeric, pac_v numeric, pac_l numeric, pac_total numeric,
  litros_solidos numeric, peso_produto_kg numeric, skus_sem_dimensao bigint)
RETURNS TABLE(pacotes_g integer, pacotes_p integer, pacotes_v integer, pacotes_l integer, pacotes_total integer,
  litros_solidos numeric, peso_produto_kg numeric, peso_expedido_kg numeric, skus_sem_dimensao integer,
  caixas_modelo numeric, caixas_estimadas integer, caixas_min integer, caixas_max integer, caixas_fonte text,
  caixas_piso_fisico integer, piso_excede_modelo boolean, cubagem_expedicao_m3 numeric, fator_embalagem numeric,
  peso_taxado_previsto numeric, banda_faixa text, banda_fallback boolean)
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $fn$
-- EMBALAGEM-COMUM (07/12/2026): miolo unico do modelo de caixas; vw_pedido_embalagem (por pedido) e fn_embalagem_por_itens (carrinho) chamam aqui.
WITH base AS (
  SELECT $1 AS pac_g, $2 AS pac_p, $3 AS pac_v, $4 AS pac_l, $5 AS pac_total, $6 AS litros_solidos, $7 AS peso_produto_kg, $8 AS skus_sem_dimensao
), coef AS (
  SELECT max(e.pacotes_por_caixa) FILTER (WHERE e.classe = 'G') AS kg,
         max(e.pacotes_por_caixa) FILTER (WHERE e.classe = 'P') AS kp,
         max(e.pacotes_por_caixa) FILTER (WHERE e.classe = 'V') AS kv,
         max(e.pacotes_por_caixa) FILTER (WHERE e.classe = 'L') AS kl
    FROM embalagem_classe_consumo e WHERE e.ativo
), par AS (
  SELECT (SELECT valor FROM embalagem_parametro WHERE chave = 'fator_embalagem_cubagem' AND ativo) AS f_emb,
         (SELECT valor FROM embalagem_parametro WHERE chave = 'ocupacao_max_caixa_pct' AND ativo) AS ocup,
         (SELECT valor FROM embalagem_parametro WHERE chave = 'fator_tara_peso' AND ativo) AS tara,
         (SELECT valor FROM embalagem_parametro WHERE chave = 'fator_cubagem_kg_m3' AND ativo) AS fator_cub,
         (SELECT valor FROM embalagem_parametro WHERE chave = 'banda_caixas_min' AND ativo) AS b_min_global,
         (SELECT valor FROM embalagem_parametro WHERE chave = 'banda_caixas_max' AND ativo) AS b_max_global,
         (SELECT max(volume_util_l) FROM embalagens_expedicao WHERE ativo) AS l_util_max
), calc AS (
  SELECT b.*, c.*, p.*,
    COALESCE(b.pac_g, 0::numeric) / c.kg + COALESCE(b.pac_p, 0::numeric) / c.kp + COALESCE(b.pac_v, 0::numeric) / c.kv + COALESCE(b.pac_l, 0::numeric) / c.kl AS modelo,
    b.litros_solidos / (p.l_util_max * p.ocup / 100.0) AS piso
  FROM base b CROSS JOIN coef c CROSS JOIN par p
), faixado AS (
  SELECT calc.*, GREATEST(ceil(calc.modelo), 1::numeric) AS ce, f.faixa_codigo,
    COALESCE(f.banda_min, calc.b_min_global) AS b_min, COALESCE(f.banda_max, calc.b_max_global) AS b_max
  FROM calc
  LEFT JOIN embalagem_banda_faixa f ON f.ativo AND GREATEST(ceil(calc.modelo), 1::numeric) >= f.caixas_de::numeric
    AND (f.caixas_ate IS NULL OR GREATEST(ceil(calc.modelo), 1::numeric) <= f.caixas_ate::numeric)
)
SELECT COALESCE(pac_g, 0::numeric)::integer, COALESCE(pac_p, 0::numeric)::integer, COALESCE(pac_v, 0::numeric)::integer,
  COALESCE(pac_l, 0::numeric)::integer, pac_total::integer,
  round(litros_solidos, 1), round(peso_produto_kg, 3), round(peso_produto_kg * tara, 2), skus_sem_dimensao::integer,
  round(modelo, 2), ce::integer, GREATEST(floor(modelo * b_min), 1::numeric)::integer, GREATEST(ceil(modelo * b_max), 1::numeric)::integer,
  'modelo_classes'::text, ceil(piso)::integer, ceil(piso) > ceil(modelo),
  round(litros_solidos * f_emb / 1000.0, 4), f_emb,
  round(GREATEST(peso_produto_kg * tara, litros_solidos * f_emb * (COALESCE(fator_cub, 300::numeric) / 1000.0),
    CASE WHEN ce = 1::numeric AND GREATEST(peso_produto_kg * tara, litros_solidos * f_emb * (COALESCE(fator_cub, 300::numeric) / 1000.0)) > 0::numeric
      THEN COALESCE((SELECT ep.valor FROM embalagem_parametro ep WHERE ep.chave = 'peso_minimo_1_caixa_kg' AND ep.ativo), 0::numeric)
      ELSE 0::numeric END), 1),
  COALESCE(faixa_codigo, 'global'::text), faixa_codigo IS NULL
FROM faixado
$fn$;

CREATE OR REPLACE VIEW public.vw_pedido_embalagem AS
 WITH base AS (
   SELECT i.pedido_id,
     sum(i.quantidade) FILTER (WHERE c.classe = 'G') AS pac_g,
     sum(i.quantidade) FILTER (WHERE c.classe = 'P') AS pac_p,
     sum(i.quantidade) FILTER (WHERE c.classe = 'V') AS pac_v,
     sum(i.quantidade) FILTER (WHERE c.classe = 'L') AS pac_l,
     sum(i.quantidade) AS pac_total,
     sum(i.quantidade * c.volume_l) AS litros_solidos,
     sum(i.quantidade * c.peso_g) / 1000.0 AS peso_produto_kg,
     count(*) FILTER (WHERE c.sku IS NULL) AS skus_sem_dimensao
   FROM pedido_itens i LEFT JOIN vw_sku_embalagem_classe c ON c.sku = i.sku
   GROUP BY i.pedido_id)
 SELECT b.pedido_id, f.pacotes_g, f.pacotes_p, f.pacotes_v, f.pacotes_l, f.pacotes_total, f.litros_solidos, f.peso_produto_kg,
   f.peso_expedido_kg, f.skus_sem_dimensao, f.caixas_modelo, f.caixas_estimadas, f.caixas_min, f.caixas_max, f.caixas_fonte,
   f.caixas_piso_fisico, f.piso_excede_modelo, f.cubagem_expedicao_m3, f.fator_embalagem::numeric(12,4) AS fator_embalagem,
   f.peso_taxado_previsto, f.banda_faixa, f.banda_fallback
 FROM base b CROSS JOIN LATERAL public.fn_embalagem_calcular(b.pac_g, b.pac_p, b.pac_v, b.pac_l, b.pac_total, b.litros_solidos, b.peso_produto_kg, b.skus_sem_dimensao) f;

CREATE OR REPLACE FUNCTION public.fn_embalagem_por_itens(p_itens jsonb)
RETURNS SETOF record LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $fn$ SELECT NULL::record WHERE false $fn$;
DROP FUNCTION public.fn_embalagem_por_itens(jsonb);
CREATE FUNCTION public.fn_embalagem_por_itens(p_itens jsonb)
RETURNS TABLE(caixas_estimadas integer, peso_produto_kg numeric, cubagem_expedicao_m3 numeric)
LANGUAGE sql STABLE SET search_path TO 'public', 'pg_catalog'
AS $fn$
  WITH it AS (SELECT x.sku, x.quantidade FROM jsonb_to_recordset(coalesce(p_itens,'[]'::jsonb)) x(sku text, quantidade numeric)),
  base AS (
    SELECT sum(i.quantidade) FILTER (WHERE c.classe = 'G') AS pac_g, sum(i.quantidade) FILTER (WHERE c.classe = 'P') AS pac_p,
      sum(i.quantidade) FILTER (WHERE c.classe = 'V') AS pac_v, sum(i.quantidade) FILTER (WHERE c.classe = 'L') AS pac_l,
      sum(i.quantidade) AS pac_total, sum(i.quantidade * c.volume_l) AS litros_solidos,
      sum(i.quantidade * c.peso_g) / 1000.0 AS peso_produto_kg, count(*) FILTER (WHERE c.sku IS NULL) AS skus_sem_dimensao
    FROM it i LEFT JOIN vw_sku_embalagem_classe c ON c.sku = i.sku HAVING count(*) > 0)
  SELECT f.caixas_estimadas, f.peso_produto_kg, f.cubagem_expedicao_m3
  FROM base b CROSS JOIN LATERAL public.fn_embalagem_calcular(b.pac_g, b.pac_p, b.pac_v, b.pac_l, b.pac_total, b.litros_solidos, b.peso_produto_kg, b.skus_sem_dimensao) f
$fn$;

-- MIOLO do plano Correios: caixa, peso por caixa, limites e elegibilidade (regra unica).
CREATE OR REPLACE FUNCTION public.fn_correios_plano_volumes_miolo(
  p_cep_origem text, p_cep_destino text, p_n int, p_peso_kg numeric, p_cub_m3 numeric,
  p_avisos jsonb DEFAULT '[]'::jsonb, p_origem_assumida boolean DEFAULT false, p_dest_fallback boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_cx record; v_api record; v_tara numeric; v_teto numeric; v_pmax numeric; v_smax numeric; v_lmax numeric;
  v_peso_cx_kg numeric; v_litros_cx numeric; v_situacao text := 'elegivel'; v_motivo text;
  v_avisos jsonb := coalesce(p_avisos,'[]'::jsonb); v_no_limite boolean := false; v_n int := p_n;
BEGIN
  SELECT a.transportadora_id, a.nome INTO v_api FROM public.transp_cotacao_api a WHERE a.codigo = 'correios' AND a.ativo;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'motivo','Correios não cadastrado/ativo em transp_cotacao_api'); END IF;
  IF p_cep_origem IS NULL OR length(p_cep_origem) <> 8 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Centro de origem sem CEP cadastrado (centro_distribuicao.cep)');
  END IF;
  IF p_cep_destino IS NULL OR length(p_cep_destino) <> 8 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Pedido sem CEP de destino válido (nem no endereço de entrega, nem no cadastro do parceiro)');
  END IF;
  SELECT max(valor) FILTER (WHERE chave='fator_tara_peso'), max(valor) FILTER (WHERE chave='correios_teto_suave_volumes'),
         max(valor) FILTER (WHERE chave='correios_peso_max_kg'), max(valor) FILTER (WHERE chave='correios_soma_dim_max_cm'),
         max(valor) FILTER (WHERE chave='correios_maior_lado_max_cm')
    INTO v_tara, v_teto, v_pmax, v_smax, v_lmax FROM public.embalagem_parametro WHERE ativo;
  IF v_teto IS NULL OR v_pmax IS NULL OR v_smax IS NULL OR v_lmax IS NULL THEN
    RETURN jsonb_build_object('ok',false,'motivo','Parâmetros correios_* ausentes ou inativos em embalagem_parametro');
  END IF;
  v_tara := COALESCE(v_tara, 1);
  IF v_n IS NULL OR v_n <= 0 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Pedido sem nº de caixas (nem gravado, nem calculável pelo modelo de embalagem)');
  END IF;
  IF p_peso_kg IS NULL OR p_peso_kg <= 0 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Pedido sem peso. Rode o cálculo de peso no card do pedido.');
  END IF;
  v_peso_cx_kg := p_peso_kg * v_tara / v_n;
  v_litros_cx := CASE WHEN p_cub_m3 IS NOT NULL THEN p_cub_m3 * 1000 / v_n END;
  IF v_litros_cx IS NULL THEN
    SELECT * INTO v_cx FROM public.embalagens_expedicao WHERE ativo AND eh_referencia_cubagem LIMIT 1;
    v_avisos := v_avisos || to_jsonb('Sem cubagem: usada a caixa de referência'::text);
  ELSE
    SELECT * INTO v_cx FROM public.embalagens_expedicao WHERE ativo AND volume_util_l >= v_litros_cx ORDER BY volume_util_l ASC LIMIT 1;
    IF NOT FOUND THEN
      SELECT * INTO v_cx FROM public.embalagens_expedicao WHERE ativo ORDER BY volume_util_l DESC LIMIT 1;
      v_no_limite := true;
      v_avisos := v_avisos || to_jsonb('Cubagem por caixa maior que a maior caixa cadastrada: usada a maior'::text);
    END IF;
  END IF;
  IF v_cx IS NULL THEN RETURN jsonb_build_object('ok',false,'motivo','Nenhuma caixa ativa em embalagens_expedicao'); END IF;
  IF v_peso_cx_kg > v_pmax THEN
    v_situacao := 'inelegivel'; v_motivo := format('Peso por caixa %s kg acima do limite de %s kg', round(v_peso_cx_kg,1), v_pmax::int);
  ELSIF (v_cx.comprimento_cm + v_cx.largura_cm + v_cx.altura_cm) > v_smax THEN
    v_situacao := 'inelegivel'; v_motivo := format('Soma das dimensões da caixa %s acima de %s cm', v_cx.codigo, v_smax::int);
  ELSIF GREATEST(v_cx.comprimento_cm, v_cx.largura_cm, v_cx.altura_cm) > v_lmax THEN
    v_situacao := 'inelegivel'; v_motivo := format('Maior lado da caixa %s acima de %s cm', v_cx.codigo, v_lmax::int);
  ELSIF v_n > v_teto THEN
    v_situacao := 'improvavel'; v_motivo := format('%s volumes — acima do teto de %s para Correios', v_n, v_teto::int);
  END IF;
  IF p_origem_assumida THEN v_avisos := v_avisos || to_jsonb('Origem assumida: XPM-SC (pedido sem centro de origem)'::text); END IF;
  IF p_dest_fallback THEN v_avisos := v_avisos || to_jsonb('CEP de destino do cadastro do parceiro (pedido sem CEP de entrega)'::text); END IF;
  RETURN jsonb_build_object(
    'ok', true, 'transportadora_id', v_api.transportadora_id, 'transportadora_nome', v_api.nome,
    'cep_origem', p_cep_origem, 'cep_destino', p_cep_destino,
    'origem_assumida', coalesce(p_origem_assumida,false), 'destino_fallback', coalesce(p_dest_fallback,false),
    'n_volumes', v_n,
    'volume', jsonb_build_object('peso_g', ceil(v_peso_cx_kg * 1000)::int,
      'comprimento_cm', v_cx.comprimento_cm, 'largura_cm', v_cx.largura_cm, 'altura_cm', v_cx.altura_cm,
      'caixa', v_cx.codigo, 'litros_por_caixa', round(v_litros_cx,1), 'caixa_no_limite', v_no_limite),
    'peso_total_kg', round(p_peso_kg * v_tara, 2), 'situacao', v_situacao, 'motivo', v_motivo, 'avisos', v_avisos);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_correios_plano_volumes(p_pedido_id uuid, p_centro_codigo text DEFAULT NULL::text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ped record; v_emb record; v_cep_o text; v_cep_d text; v_origem_assumida boolean := false; v_dest_fallback boolean := false;
  v_n int; v_avisos jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.transp_cotacao_api a WHERE a.codigo = 'correios' AND a.ativo) THEN
    RETURN jsonb_build_object('ok',false,'motivo','Correios não cadastrado/ativo em transp_cotacao_api');
  END IF;
  SELECT p.id, p.origem_centro_id, p.peso_bruto_total, p.caixas_estimadas, p.cubagem_expedicao,
         NULLIF(regexp_replace(COALESCE(p.endereco_entrega->>'cep',''),'\D','','g'),'') AS cep_entrega,
         NULLIF(regexp_replace(COALESCE(pc.cep,''),'\D','','g'),'') AS cep_parceiro
    INTO v_ped FROM public.pedidos p LEFT JOIN public.parceiros_comerciais pc ON pc.id = p.parceiro_id WHERE p.id = p_pedido_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'motivo','Pedido não encontrado'); END IF;
  -- VD-SAI-SC-CORREIOS (23/11/2026): CD informado manda na origem.
  IF nullif(btrim(coalesce(p_centro_codigo,'')),'') IS NOT NULL THEN
    SELECT regexp_replace(COALESCE(cep,''),'\D','','g') INTO v_cep_o FROM public.centro_distribuicao WHERE codigo = upper(btrim(p_centro_codigo)) AND ativo;
  ELSIF v_ped.origem_centro_id IS NOT NULL THEN
    SELECT regexp_replace(COALESCE(cep,''),'\D','','g') INTO v_cep_o FROM public.centro_distribuicao WHERE id = v_ped.origem_centro_id;
  ELSE
    v_origem_assumida := true;
    SELECT regexp_replace(COALESCE(cep,''),'\D','','g') INTO v_cep_o FROM public.centro_distribuicao WHERE codigo = 'XPM-SC';
  END IF;
  IF v_cep_o IS NULL OR length(v_cep_o) <> 8 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Centro de origem sem CEP cadastrado (centro_distribuicao.cep)');
  END IF;
  v_cep_d := v_ped.cep_entrega;
  IF v_cep_d IS NULL THEN v_cep_d := v_ped.cep_parceiro; v_dest_fallback := v_cep_d IS NOT NULL; END IF;
  IF v_cep_d IS NULL OR length(v_cep_d) <> 8 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Pedido sem CEP de destino válido (nem no endereço de entrega, nem no cadastro do parceiro)');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.embalagem_parametro WHERE ativo AND chave='correios_teto_suave_volumes')
     OR NOT EXISTS (SELECT 1 FROM public.embalagem_parametro WHERE ativo AND chave='correios_peso_max_kg')
     OR NOT EXISTS (SELECT 1 FROM public.embalagem_parametro WHERE ativo AND chave='correios_soma_dim_max_cm')
     OR NOT EXISTS (SELECT 1 FROM public.embalagem_parametro WHERE ativo AND chave='correios_maior_lado_max_cm') THEN
    RETURN jsonb_build_object('ok',false,'motivo','Parâmetros correios_* ausentes ou inativos em embalagem_parametro');
  END IF;
  SELECT caixas_estimadas, cubagem_expedicao_m3, peso_produto_kg INTO v_emb FROM public.vw_pedido_embalagem WHERE pedido_id = p_pedido_id;
  v_n := COALESCE(v_ped.caixas_estimadas, v_emb.caixas_estimadas);
  IF v_ped.caixas_estimadas IS NULL AND v_emb.caixas_estimadas IS NOT NULL THEN
    v_avisos := v_avisos || to_jsonb('Nº de caixas vindo do modelo de embalagem (pedido sem caixas_estimadas)'::text);
  END IF;
  RETURN public.fn_correios_plano_volumes_miolo(v_cep_o, v_cep_d, v_n,
    COALESCE(NULLIF(v_ped.peso_bruto_total,0), v_emb.peso_produto_kg),
    COALESCE(v_ped.cubagem_expedicao, v_emb.cubagem_expedicao_m3), v_avisos, v_origem_assumida, v_dest_fallback);
END;
$function$;

-- VD-SC-CORREIOS (07/12/2026): plano pelos itens do carrinho (pedido novo, sem gravar).
CREATE OR REPLACE FUNCTION public.fn_correios_plano_volumes_itens(p_itens jsonb, p_cep_destino text, p_centro_codigo text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_cep_o text; v_emb record;
BEGIN
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RETURN jsonb_build_object('ok',false,'motivo','Carrinho sem itens');
  END IF;
  SELECT regexp_replace(COALESCE(cep,''),'\D','','g') INTO v_cep_o FROM public.centro_distribuicao
   WHERE codigo = upper(btrim(coalesce(p_centro_codigo,''))) AND ativo;
  SELECT * INTO v_emb FROM public.fn_embalagem_por_itens(p_itens);
  RETURN public.fn_correios_plano_volumes_miolo(v_cep_o, NULLIF(regexp_replace(coalesce(p_cep_destino,''),'\D','','g'),''),
    v_emb.caixas_estimadas, v_emb.peso_produto_kg, v_emb.cubagem_expedicao_m3);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_embalagem_calcular(numeric,numeric,numeric,numeric,numeric,numeric,numeric,bigint) FROM public, anon;
REVOKE ALL ON FUNCTION public.fn_embalagem_por_itens(jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.fn_correios_plano_volumes_miolo(text,text,int,numeric,numeric,jsonb,boolean,boolean) FROM public, anon;
REVOKE ALL ON FUNCTION public.fn_correios_plano_volumes_itens(jsonb,text,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_embalagem_calcular(numeric,numeric,numeric,numeric,numeric,numeric,numeric,bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_embalagem_por_itens(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_correios_plano_volumes_miolo(text,text,int,numeric,numeric,jsonb,boolean,boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_correios_plano_volumes_itens(jsonb,text,text) TO authenticated, service_role;