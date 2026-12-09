SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
ALTER TABLE public.marketplace_modo_modal ADD COLUMN envio_plataforma boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.marketplace_modo_modal.envio_plataforma IS 'Envio e frete sob responsabilidade da plataforma: dispensa o alerta de portador. Modalidades próprias mantêm false.';
-- Configuração inicial da nova coluna da dimensão: três linhas, nenhum pedido.
UPDATE public.marketplace_modo_modal SET envio_plataforma = true WHERE modo IN ('tiktok_envios', 'mercado_envios', 'shopee_envios');
DO $migration$
DECLARE
  v_def text;
  v_ancora text := 'WHEN ((e.marketplace_codigo = ''TIK''::text) AND (e.estagio = ''em_transporte''::text) AND (e.custo_transporte IS NULL)) THEN ''Despachado sem portador registrado — registre quem levou e o valor''::text';
  v_regra text := 'WHEN (NOT EXISTS (SELECT 1 FROM public.marketplace_loja loja_envio JOIN public.marketplace_modo_modal modo_envio ON modo_envio.modo = loja_envio.modo_entrega WHERE loja_envio.codigo = e.marketplace_codigo AND modo_envio.envio_plataforma) AND (e.estagio = ''em_transporte''::text) AND (e.custo_transporte IS NULL)) THEN ''Despachado sem portador registrado — registre quem levou e o valor''::text';
  v_antes integer;
  v_depois integer;
  v_b2c text := md5(pg_get_viewdef('public.vw_gestao_b2c'::regclass));
  v_vd text := md5(pg_get_viewdef('public.vw_venda_direta_gestao'::regclass));
BEGIN
  SELECT count(*) INTO v_antes FROM public.vw_gestao_marketplace WHERE alerta = 'Despachado sem portador registrado — registre quem levou e o valor';
  v_def := pg_get_viewdef('public.vw_gestao_marketplace'::regclass);
  IF (length(v_def) - length(replace(v_def, v_ancora, ''))) / length(v_ancora) <> 1 THEN RAISE EXCEPTION 'ALERTA-PORTADOR-MARKETPLACE: condição original ausente ou ambígua'; END IF;
  v_def := replace(v_def, v_ancora, v_regra);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_gestao_marketplace WITH (security_invoker = true) AS ' || rtrim(v_def, E'; \n');
  SELECT count(*) INTO v_depois FROM public.vw_gestao_marketplace WHERE alerta = 'Despachado sem portador registrado — registre quem levou e o valor';
  IF EXISTS (SELECT 1 FROM public.vw_gestao_marketplace WHERE id_externo IN ('TIK-0003','TIK-0004','TIK-0005','TIK-0006','TIK-0007','TIK-0008') AND alerta = 'Despachado sem portador registrado — registre quem levou e o valor') THEN RAISE EXCEPTION 'ALERTA-PORTADOR-MARKETPLACE: TikTok ainda tem alerta de portador'; END IF;
  IF v_b2c <> md5(pg_get_viewdef('public.vw_gestao_b2c'::regclass)) OR v_vd <> md5(pg_get_viewdef('public.vw_venda_direta_gestao'::regclass)) THEN RAISE EXCEPTION 'ALERTA-PORTADOR-MARKETPLACE: leitura de outro canal alterada'; END IF;
  RAISE NOTICE 'Alertas de portador no marketplace: % antes, % depois', v_antes, v_depois;
END
$migration$;