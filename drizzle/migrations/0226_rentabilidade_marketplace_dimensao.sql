SET LOCAL lock_timeout = '3s';
DO $mig$
DECLARE
  s text := pg_get_viewdef('public.vw_pedido_rentabilidade'::regclass);
  a text := E'                    WHEN (p.id_externo ~~ ''ML-%''::text) THEN ''Mercado Livre''::text\n                    WHEN (p.id_externo ~~ ''TIK-%''::text) THEN ''TikTok''::text\n';
  b text := E'                    WHEN (p.id_externo ~~ ''ML-%''::text) THEN ''MERCADO_ENVIOS''::text\n';
  c text := E'             LEFT JOIN mkt ON ((mkt.pedido_id = p.id)))\n';
  ancora text := 'LEFT JOIN nf ON ((nf.pedido_id = p.id)))';
  i int; j int;
BEGIN
  IF (length(s) - length(replace(s, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'trecho marketplace não encontrado 1x'; END IF;
  IF (length(s) - length(replace(s, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'trecho modal não encontrado 1x'; END IF;
  IF (length(s) - length(replace(s, c, ''))) / length(c) <> 1 THEN RAISE EXCEPTION 'join mkt não encontrado 1x'; END IF;
  s := replace(s, a, E'                    WHEN (mkl.codigo IS NOT NULL) THEN mkl.nome\n');
  s := replace(s, b, E'                    WHEN (mkl.modo_entrega IS NOT NULL) THEN upper(mkl.modo_entrega)\n');
  s := replace(s, c, c || E'             LEFT JOIN marketplace_loja mkl ON (((p.recebido_via = ''marketplace''::text) AND (mkl.codigo = split_part(p.id_externo, ''-''::text, 1)))))\n');
  i := strpos(s, ancora);
  IF i = 0 THEN RAISE EXCEPTION 'âncora FROM não encontrada'; END IF;
  -- último "FROM " antes da âncora (FROM da CTE base): abre um parêntese a mais para o novo join
  j := i - strpos(reverse(left(s, i - 1)), reverse('FROM ')) - 4;
  s := left(s, j - 1) || 'FROM (' || substr(s, j + 5);
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_pedido_rentabilidade AS ' || rtrim(rtrim(s), ';');
END
$mig$;