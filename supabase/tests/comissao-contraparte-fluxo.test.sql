-- Run only in the isolated PostgreSQL fixture, never against production.
-- The runner loads the applied migration and the existing title RPC before these cases.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE FUNCTION pg_temp.extrato_teste(p_nome text,p_parceiro uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; e uuid;
BEGIN
 INSERT INTO public.vendedores(tipo,nome_exibicao,email_contato,parceiro_comercial_id)
 VALUES('representante',p_nome,'fixture@example.invalid',p_parceiro) RETURNING id INTO v;
 INSERT INTO public.comissao_extrato(vendedor_id,competencia,competencia_apuracao,valor_total,pagar_ate)
 VALUES(v,'2026-11-01','2026-10-01',100,'2026-11-15') RETURNING id INTO e;
 RETURN e;
END $$;

-- Portal: create and bind CNPJ before the existing title RPC; audit exactly this document.
DO $$ DECLARE e uuid; v uuid; r jsonb; p record;
BEGIN
 e:=pg_temp.extrato_teste('Portal fixture');
 SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 r:=public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,
  '1794244067912_26116062220454892000108000000000002426110442577296.pdf','portal',NULL);
 SELECT pc.* INTO p FROM vendedores vd JOIN parceiros_comerciais pc ON pc.id=vd.parceiro_comercial_id WHERE vd.id=v;
 IF p.cnpj IS DISTINCT FROM '20454892000108' OR p.tipo IS DISTINCT FROM 'pj' OR p.razao_social IS DISTINCT FROM 'Portal fixture'
  OR (SELECT documento FROM vendedores WHERE id=v) IS DISTINCT FROM '20454892000108'
  OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NULL THEN RAISE EXCEPTION 'Portal CNPJ/title rule failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM audit_log WHERE acao='contraparte_pela_nf' AND dados_depois->>'documento_id'=r->>'documento_id') THEN RAISE EXCEPTION 'Missing audit'; END IF;
END $$;

-- Reuse a formatted existing partner, rather than create another copy.
DO $$ DECLARE e uuid; v uuid; p uuid;
BEGIN
 SELECT id INTO p FROM parceiros_comerciais WHERE cnpj='20454892000108';
 UPDATE parceiros_comerciais SET cnpj='20.454.892/0001-08' WHERE id=p;
 e:=pg_temp.extrato_teste('Reuse fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 PERFORM public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,
  '26116062220454892000108000000000002426110442577296.pdf','portal',NULL);
 IF (SELECT parceiro_comercial_id FROM vendedores WHERE id=v) IS DISTINCT FROM p THEN RAISE EXCEPTION 'Existing normalized partner not reused'; END IF;
 IF (SELECT count(*) FROM parceiros_comerciais WHERE regexp_replace(cnpj,'[^0-9]','','g')='20454892000108')<>1 THEN RAISE EXCEPTION 'Duplicate partner'; END IF;
END $$;

-- CPF is exactly 11 digits, preserves its leading zero, and produces a PF partner.
DO $$ DECLARE e uuid; v uuid; p record;
BEGIN
 e:=pg_temp.extrato_teste('CPF fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 PERFORM public._fn_comissao_documento_gravar(e,v,'rpa','24','2026-11-01',100,
  '26116062'||'1'||'00001234567890'||'0000000000024'||'2611'||'044257729'||'6.pdf','portal',NULL);
 SELECT pc.* INTO p FROM vendedores vd JOIN parceiros_comerciais pc ON pc.id=vd.parceiro_comercial_id WHERE vd.id=v;
 IF p.cnpj IS DISTINCT FROM '01234567890' OR p.tipo IS DISTINCT FROM 'pf' OR p.tipo_pessoa IS DISTINCT FROM 'PF' THEN RAISE EXCEPTION 'CPF rule failed'; END IF;
END $$;

-- A different issuer must never replace a current binding or create a title.
DO $$ DECLARE e uuid; v uuid; p uuid; r jsonb; d uuid;
BEGIN
 INSERT INTO parceiros_comerciais(cnpj,razao_social) VALUES('11111111000191','Existing fixture') RETURNING id INTO p;
 e:=pg_temp.extrato_teste('Mismatch fixture',p); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 r:=public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,
  '26116062220454892000108000000000002426110442577296.pdf','portal',NULL);
 d:=(r->>'documento_id')::uuid;
 IF (SELECT status FROM comissao_documento_fiscal WHERE id=d)<>'divergente'
  OR (SELECT parceiro_comercial_id FROM vendedores WHERE id=v) IS DISTINCT FROM p
  OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NOT NULL THEN RAISE EXCEPTION 'Mismatch protection failed'; END IF;
 IF (SELECT motivo_decisao FROM comissao_documento_fiscal WHERE id=d) IS DISTINCT FROM 'Emitente da NF (20454892000108) difere da contraparte cadastrada (11111111000191)' THEN RAISE EXCEPTION 'Wrong mismatch reason'; END IF;
 r:=public.fn_comissao_documento_decidir(d,'aceitar','Tentativa de aceitar documento divergente');
 IF (r->>'ok')::boolean IS NOT FALSE OR (SELECT status FROM comissao_documento_fiscal WHERE id=d)<>'divergente' THEN RAISE EXCEPTION 'Manual decision bypassed mismatch'; END IF;
END $$;

-- Missing issuer: no partner/title, exactly one open ADM ticket across repeated confirmations.
DO $$ DECLARE e uuid; v uuid; r jsonb; d uuid;
BEGIN
 e:=pg_temp.extrato_teste('Unreadable fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 r:=public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,'nota.pdf','portal',NULL); d:=(r->>'documento_id')::uuid;
 UPDATE comissao_documento_fiscal SET status='divergente' WHERE id=d;
 PERFORM public.fn_comissao_documento_decidir(d,'aceitar','Valor do documento conferido manualmente');
 IF (SELECT count(*) FROM chamado WHERE entidade_ref='comissao_extrato:'||e::text)<>1
  OR (SELECT parceiro_comercial_id FROM vendedores WHERE id=v) IS NOT NULL
  OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NOT NULL THEN RAISE EXCEPTION 'Unreadable/idempotent ticket rule failed'; END IF;
END $$;

-- NF Stage must already be associated at INSERT; use its supplier name, not the filename.
DO $$ DECLARE e uuid; v uuid; n uuid; p record;
BEGIN
 e:=pg_temp.extrato_teste('Stage fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 INSERT INTO nfs_stage(fornecedor_cnpj,fornecedor_razao_social,tipo_documento,nf_numero,nf_data_emissao,valor)
 VALUES('22.222.222/0001-22','Issuer from stage','nfse','8','2026-11-01',100) RETURNING id INTO n;
 PERFORM public._fn_comissao_documento_gravar(e,v,'nf_servico','8','2026-11-01',100,NULL,'nf_stage',NULL,n);
 SELECT pc.* INTO p FROM vendedores vd JOIN parceiros_comerciais pc ON pc.id=vd.parceiro_comercial_id WHERE vd.id=v;
 IF p.cnpj IS DISTINCT FROM '22222222000122' OR p.razao_social IS DISTINCT FROM 'Issuer from stage'
  OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NULL
  OR (SELECT conta_pagar_id FROM nfs_stage WHERE id=n) IS NULL THEN RAISE EXCEPTION 'Stage binding/title failed'; END IF;
END $$;

-- The live stage matching path must also insert its link before automatic confirmation.
DO $$ DECLARE e uuid; v uuid; n uuid; p uuid;
BEGIN
 INSERT INTO parceiros_comerciais(cnpj,razao_social) VALUES('33333333000133','Matched stage fixture') RETURNING id INTO p;
 e:=pg_temp.extrato_teste('Matched stage',p); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 INSERT INTO nfs_stage(fornecedor_cnpj,tipo_documento,nf_numero,nf_data_emissao,valor)
 VALUES('33333333000133','nfse','9','2026-11-01',100) RETURNING id INTO n;
 PERFORM public.fn_comissao_casar_nf(n);
 IF NOT EXISTS(SELECT 1 FROM comissao_documento_fiscal WHERE extrato_id=e AND nfs_stage_id=n AND status='conferido')
  OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NULL THEN RAISE EXCEPTION 'Stage matching link order failed'; END IF;
END $$;

-- UPDATE through aceitar resolves and titles too; a value-divergent INSERT never binds early.
DO $$ DECLARE e uuid; v uuid; r jsonb; d uuid;
BEGIN
 e:=pg_temp.extrato_teste('Decision fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 r:=public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',99,
  '26116062220454892000108000000000002426110442577296.pdf','portal',NULL); d:=(r->>'documento_id')::uuid;
 IF (SELECT parceiro_comercial_id FROM vendedores WHERE id=v) IS NOT NULL THEN RAISE EXCEPTION 'Bound before confirmation'; END IF;
 r:=public.fn_comissao_documento_decidir(d,'aceitar','Aceitar a diferença de valor conferida');
 IF (r->>'ok')::boolean IS NOT TRUE OR (SELECT cpr_id FROM comissao_extrato WHERE id=e) IS NULL THEN RAISE EXCEPTION 'UPDATE decision did not generate title'; END IF;
END $$;

-- Unexpected title errors must roll back the document and automatic partner binding.
-- Automatic binding must not consume an older stage NF; manual binding retains its cascade.
DO $$ DECLARE e uuid; v uuid; n uuid; r jsonb; d uuid; p uuid; manual uuid;
BEGIN
 e:=pg_temp.extrato_teste('History fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 INSERT INTO nfs_stage(fornecedor_cnpj,tipo_documento,nf_numero,nf_data_emissao,valor)
 VALUES('44444444000144','nfse','999','2026-10-01',100) RETURNING id INTO n;
 r:=public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,
  '26116062'||'2'||'44444444000144'||'0000000000024'||'2611'||'044257729'||'6.pdf','portal',NULL);
 d:=(r->>'documento_id')::uuid;
 IF (SELECT count(*) FROM comissao_documento_fiscal WHERE extrato_id=e)<>1
  OR (SELECT status FROM comissao_documento_fiscal WHERE id=d)<>'conferido'
  OR (SELECT conta_pagar_id FROM nfs_stage WHERE id=n) IS NOT NULL THEN RAISE EXCEPTION 'Automatic binding consumed historical stage'; END IF;
 IF coalesce(current_setting('sncf.comissao_resolvendo_contraparte',true),'')='1' THEN RAISE EXCEPTION 'Automatic binding context not restored'; END IF;
 INSERT INTO parceiros_comerciais(cnpj,razao_social) VALUES('55555555000155','Manual cascade fixture') RETURNING id INTO p;
 manual:=pg_temp.extrato_teste('Manual cascade'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=manual;
 INSERT INTO nfs_stage(fornecedor_cnpj,tipo_documento,nf_numero,nf_data_emissao,valor)
 VALUES('55555555000155','nfse','10','2026-11-01',100);
 UPDATE vendedores SET parceiro_comercial_id=p WHERE id=v;
 IF (SELECT cpr_id FROM comissao_extrato WHERE id=manual) IS NULL THEN RAISE EXCEPTION 'Manual binding cascade changed'; END IF;
END $$;

-- Unexpected title errors must roll back the document and automatic partner binding.
DO $$ DECLARE e uuid; v uuid; falhou boolean:=false;
BEGIN
 e:=pg_temp.extrato_teste('Rollback fixture'); SELECT vendedor_id INTO v FROM comissao_extrato WHERE id=e;
 UPDATE plano_contas SET ativo=false WHERE codigo='02.08';
 BEGIN
  PERFORM public._fn_comissao_documento_gravar(e,v,'nf_servico','24','2026-11-01',100,
   '26116062220454892000108000000000002426110442577296.pdf','portal',NULL);
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM NOT LIKE '%02.08%' THEN RAISE; END IF; falhou:=true;
 END;
 IF NOT falhou OR (SELECT parceiro_comercial_id FROM vendedores WHERE id=v) IS NOT NULL
  OR EXISTS(SELECT 1 FROM comissao_documento_fiscal WHERE extrato_id=e) THEN RAISE EXCEPTION 'FAIL-LOUD rollback failed'; END IF;
 UPDATE plano_contas SET ativo=true WHERE codigo='02.08';
END $$;
ROLLBACK;