SET LOCAL lock_timeout = '3s';
-- CODIGO-POR-SISTEMA passo 2 (02/12/2026): tudo que conversa com a XPM usa fn_produto_codigo_sistema(sku,'XPM').
-- Reescreve as definições atuais por substituição exata (falha se o trecho esperado não existir).
DO $mig$
DECLARE
  r record; v_def text; v_n int; v_opt text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('v','vw_xpm_cadastro_divergencia','btrim(x.codigo) = btrim(s.codigo_externo)','btrim(x.codigo) = btrim(fn_produto_codigo_sistema(s.sku, ''XPM''))',1),
    ('v','vw_xpm_card_medidas','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',1),
    ('v','vw_shopify_cadastro_fila','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',1),
    ('v','vw_conciliacao_fila_todas','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',2),
    ('v','vw_conciliacao_fila_todas','upper(p.codigo_externo) = upper(x.codigo)','upper(fn_produto_codigo_sistema(p.sku, ''XPM'')) = upper(x.codigo)',1),
    ('v','vw_produto_conciliacao','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',1),
    ('v','vw_produto_mesa_fase','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',1),
    ('v','vw_produto_mesa_lista','upper(x.codigo) = upper(p.codigo_externo)','upper(x.codigo) = upper(fn_produto_codigo_sistema(p.sku, ''XPM''))',1),
    ('v','vw_produto_export_sncf_fop','WHERE x.codigo = ANY (ARRAY[s.sku, s.codigo_externo])','WHERE x.codigo = ANY (ARRAY[s.sku, s.codigo_externo, fn_produto_codigo_sistema(s.sku, ''XPM'')])',1),
    ('f','fn_xpm_payload_expedicao','''codigoProduto'', fn_produto_codigo_externo(i->>''sku'')','''codigoProduto'', fn_produto_codigo_sistema(i->>''sku'', ''XPM'')',1),
    ('f','fn_xpm_payload_cadastro','where btrim(codigo)=btrim(s.codigo_externo)','where btrim(codigo)=btrim(fn_produto_codigo_sistema(s.sku, ''XPM''))',1),
    ('f','fn_xpm_payload_cadastro','''codigo'', left(btrim(s.codigo_externo),60)','''codigo'', left(btrim(fn_produto_codigo_sistema(s.sku, ''XPM'')),60)',1),
    ('f','fn_xpm_payload_cadastro','''codigoProduto'', left(btrim(s.codigo_externo),60)','''codigoProduto'', left(btrim(fn_produto_codigo_sistema(s.sku, ''XPM'')),60)',1),
    ('f','fn_xpm_payload_cadastro','''codigo_externo'', s.codigo_externo,','''codigo_externo'', s.codigo_externo, ''codigo_xpm'', fn_produto_codigo_sistema(s.sku, ''XPM''),',1),
    ('f','fn_produto_sku_por_codigo','  select coalesce(
','  select coalesce(
    -- CODIGO-POR-SISTEMA (02/12/2026): código de sistema externo (ex.: XPM) vence as regras abaixo.
    (select sku from produto_codigo_sistema where upper(btrim(codigo)) = upper(btrim(p_codigo)) order by sistema limit 1),
',1),
    ('f','fn_trg_produto_codigo_externo','where btrim(x.codigo) = btrim(OLD.codigo_externo)) then','where btrim(x.codigo) = btrim(OLD.codigo_externo))
     -- CODIGO-POR-SISTEMA: com o código da XPM preservado em produto_codigo_sistema a troca é permitida.
     and not exists (select 1 from produto_codigo_sistema c where c.sku = OLD.sku and c.sistema = ''XPM'') then',1)
  ) AS t(tipo, nome, de, para, esperado)
  LOOP
    IF r.tipo = 'v' THEN v_def := pg_get_viewdef(('public.'||r.nome)::regclass, true);
    ELSE v_def := pg_get_functiondef(('public.'||r.nome)::regproc); END IF;
    v_n := (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de);
    IF v_n <> r.esperado THEN
      RAISE EXCEPTION '%: esperava % ocorrência(s) de [%], achou %', r.nome, r.esperado, r.de, v_n;
    END IF;
    v_def := replace(v_def, r.de, r.para);
    IF r.tipo = 'v' THEN
      SELECT coalesce(' WITH (' || array_to_string(reloptions, ', ') || ')', '') INTO v_opt FROM pg_class WHERE oid = ('public.'||r.nome)::regclass;
      EXECUTE format('CREATE OR REPLACE VIEW public.%I%s AS %s', r.nome, v_opt, rtrim(v_def, E'; \n'));
    ELSE EXECUTE v_def; END IF;
  END LOOP;
END $mig$;