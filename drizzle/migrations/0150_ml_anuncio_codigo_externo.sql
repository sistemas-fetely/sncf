SET LOCAL lock_timeout = '3s';
-- Só amplia a identidade dos espelhos; fase, kits, reset, permissões e dados ficam intactos.
DO $migration$
DECLARE fonte text; antes text; depois text;
BEGIN
  fonte := pg_get_functiondef('public.fn_ml_produtos_elegiveis(boolean)'::regprocedure);
  antes := 'a.sku=f.sku';
  depois := 'a.sku IN (f.sku, p.codigo_externo)';
  IF (length(fonte) - length(replace(fonte, antes, ''))) / length(antes) <> 3 THEN
    RAISE EXCEPTION 'Elegibilidade ML mudou: esperados três casamentos de SKU';
  END IF;
  EXECUTE replace(fonte, antes, depois);

  fonte := pg_get_functiondef('public.fn_ml_anuncio_novo_conferir()'::regprocedure);
  antes := 'b.sku = i->>''sku''';
  depois := '(b.sku = i->>''sku'' OR EXISTS (SELECT 1 FROM public.sncf_produtos p WHERE (p.sku = i->>''sku'' OR p.codigo_externo = i->>''sku'') AND b.sku IN (p.sku, p.codigo_externo)))';
  IF (length(fonte) - length(replace(fonte, antes, ''))) / length(antes) <> 1 THEN
    RAISE EXCEPTION 'Conferência ML mudou: esperado um casamento de SKU';
  END IF;
  EXECUTE replace(fonte, antes, depois);
END $migration$;
-- CREATE OR REPLACE preserva grants; nenhuma concessão nova.