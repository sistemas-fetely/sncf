SET LOCAL lock_timeout = '3s';
CREATE TABLE public.bi_periodo_dim(codigo smallint PRIMARY KEY CHECK (codigo BETWEEN 0 AND 5), label text NOT NULL, hora_ini smallint NOT NULL, hora_fim smallint NOT NULL, ordem smallint NOT NULL);
INSERT INTO public.bi_periodo_dim VALUES (0,'00–04h',0,4,0),(1,'04–08h',4,8,1),(2,'08–12h',8,12,2),(3,'12–16h',12,16,3),(4,'16–20h',16,20,4),(5,'20–24h',20,24,5);
CREATE TABLE public.bi_venda_periodo(canal text NOT NULL REFERENCES public.bi_canal_dim(codigo), dia date NOT NULL, periodo smallint NOT NULL REFERENCES public.bi_periodo_dim(codigo), pedidos integer NOT NULL DEFAULT 0, receita_liquida numeric NOT NULL DEFAULT 0, itens integer NOT NULL DEFAULT 0, calculado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(canal,dia,periodo));
GRANT SELECT ON public.bi_periodo_dim, public.bi_venda_periodo TO authenticated;
GRANT ALL ON public.bi_periodo_dim, public.bi_venda_periodo TO service_role;
ALTER TABLE public.bi_periodo_dim ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bi_venda_periodo ENABLE ROW LEVEL SECURITY;
CREATE POLICY bi_leitura ON public.bi_periodo_dim FOR SELECT TO authenticated USING (public.fn_bi_pode_ler());
CREATE POLICY bi_leitura ON public.bi_venda_periodo FOR SELECT TO authenticated USING (public.fn_bi_pode_ler());

CREATE OR REPLACE FUNCTION public.fn_bi_venda_periodo_calcular(p_canal text, p_dia date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE v_inicio timestamptz; v_fim timestamptz;
BEGIN
 IF p_canal IS DISTINCT FROM 'b2c' OR p_dia IS NULL THEN RAISE EXCEPTION 'Canal ainda não implementado ou dia inválido.'; END IF;
 v_inicio:=p_dia::timestamp AT TIME ZONE 'America/Sao_Paulo'; v_fim:=(p_dia+1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
 WITH pagos AS (SELECT shopify_id, (extract(hour FROM paid_at AT TIME ZONE 'America/Sao_Paulo')::int/4)::smallint faixa, coalesce(total,0)-coalesce(refunded_amount,0) liquida FROM public.shopify_pedidos WHERE paid_at>=v_inicio AND paid_at<v_fim AND cancelled_at IS NULL),
 itens AS (SELECT p.faixa, sum(coalesce(i.current_quantity,i.quantity,0))::integer qtd FROM public.shopify_itens i JOIN pagos p ON p.shopify_id=i.pedido_id GROUP BY p.faixa),
 agg AS (SELECT faixa, count(*)::integer pedidos, sum(liquida) receita FROM pagos GROUP BY faixa)
 INSERT INTO public.bi_venda_periodo(canal,dia,periodo,pedidos,receita_liquida,itens,calculado_em)
 SELECT p_canal,p_dia,d.codigo,coalesce(a.pedidos,0),coalesce(a.receita,0),coalesce(t.qtd,0),now()
 FROM public.bi_periodo_dim d LEFT JOIN agg a ON a.faixa=d.codigo LEFT JOIN itens t ON t.faixa=d.codigo
 ON CONFLICT(canal,dia,periodo) DO UPDATE SET pedidos=excluded.pedidos,receita_liquida=excluded.receita_liquida,itens=excluded.itens,calculado_em=now();
 RETURN jsonb_build_object('ok',true,'canal',p_canal,'dia',p_dia);
END; $f$;
REVOKE EXECUTE ON FUNCTION public.fn_bi_venda_periodo_calcular(text,date) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_bi_venda_periodo_calcular(text,date) TO service_role;

DO $d$
DECLARE v text; n text;
BEGIN
 v:=pg_get_functiondef('public.fn_bi_venda_dia_calcular(text,date)'::regprocedure);
 IF position('fn_bi_venda_periodo_calcular' IN v)>0 THEN RETURN; END IF;
 n:=replace(v,' RETURN jsonb_build_object(''ok'',true,''canal'',p_canal,''dia'',p_dia);',' PERFORM public.fn_bi_venda_periodo_calcular(p_canal,p_dia);
 RETURN jsonb_build_object(''ok'',true,''canal'',p_canal,''dia'',p_dia);');
 IF n=v THEN RAISE EXCEPTION 'patch fn_bi_venda_dia_calcular: trecho não encontrado'; END IF;
 EXECUTE n;
END $d$;