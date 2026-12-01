SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE
  v_def text;
  v_antigo text := $old$  IF d.parceiro_id IS NOT NULL THEN
    SELECT pc.razao_social AS nome, regexp_replace(coalesce(pc.cpf, pc.cnpj, ''),'\D','','g') doc, CASE WHEN pc.tipo_pessoa = 'PJ' THEN 'J' ELSE 'F' END tp
      INTO v_cli FROM parceiros_comerciais pc WHERE pc.id = d.parceiro_id;
  END IF;$old$;
  v_novo text := $new$  -- REENVIO-DESTINATARIO (01/12/2026): escalares sempre atribuídos; parceiro do pedido como reserva.
  SELECT pc.razao_social, regexp_replace(coalesce(pc.cpf, pc.cnpj, ''),'\D','','g'),
         CASE WHEN pc.tipo_pessoa = 'PJ' THEN 'J' ELSE 'F' END
    INTO v_cli_nome, v_cli_doc, v_cli_tp
    FROM parceiros_comerciais pc
   WHERE pc.id = coalesce(d.parceiro_id, (SELECT p.parceiro_id FROM pedidos p WHERE p.id = d.pedido_id));$new$;
BEGIN
  v_def := pg_get_functiondef('public.fn_refaturar_dados_nf_substituta(uuid)'::regprocedure);
  IF strpos(v_def, 'v_cli record;') = 0 OR strpos(v_def, v_antigo) = 0 OR
     strpos(v_def, 'END tp INTO v_cli;') = 0 THEN
    RAISE EXCEPTION 'Definição do destinatário mudou; revisar antes de corrigir.';
  END IF;
  v_def := replace(v_def, 'v_cli record;', 'v_cli_nome text := NULL; v_cli_doc text := NULL; v_cli_tp text := NULL;');
  v_def := replace(v_def, v_antigo, v_novo);
  v_def := replace(v_def, 'END tp INTO v_cli;', 'END tp INTO v_cli_nome, v_cli_doc, v_cli_tp;');
  v_def := replace(replace(replace(v_def, 'v_cli.nome', 'v_cli_nome'), 'v_cli.doc', 'v_cli_doc'), 'v_cli.tp', 'v_cli_tp');
  EXECUTE v_def;
END;
$migration$;