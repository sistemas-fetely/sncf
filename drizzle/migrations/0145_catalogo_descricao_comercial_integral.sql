SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE
  definicao text;
  trecho text := 'nullif(btrim(x.descricao_produto), '''')';
BEGIN
  definicao := pg_get_functiondef('public.fn_upsert_catalogo(jsonb)'::regprocedure);
  IF (length(definicao) - length(replace(definicao, trecho, ''))) / length(trecho) <> 1 THEN
    RAISE EXCEPTION 'Contrato de fn_upsert_catalogo mudou: esperado um único trecho de descrição comercial.';
  END IF;
  -- Preserve empty-to-NULL compatibility; nonempty commercial descriptions are verbatim.
  definicao := replace(definicao, trecho, 'CASE WHEN nullif(btrim(x.descricao_produto), '''') IS NULL THEN NULL ELSE x.descricao_produto END');
  EXECUTE definicao;
END
$migration$;