SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_nf_parceiro_completar_itens(p_atual jsonb, p_novo jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT CASE WHEN p_atual IS NULL OR p_atual = '[]'::jsonb THEN p_novo ELSE
   (SELECT jsonb_agg(CASE WHEN nullif(coalesce(a.it->>'ean',a.it->>'codigo_barras'),'') IS NOT NULL THEN a.it
     ELSE a.it || coalesce((SELECT jsonb_build_object('ean',n.it->>'ean') FROM jsonb_array_elements(coalesce(p_novo,'[]')) n(it)
       WHERE coalesce(n.it->>'codigo',n.it->>'codigo_produto') = coalesce(a.it->>'codigo',a.it->>'codigo_produto')
         AND nullif(n.it->>'ean','') IS NOT NULL LIMIT 1),'{}'::jsonb) END ORDER BY a.ord)
    FROM jsonb_array_elements(p_atual) WITH ORDINALITY a(it,ord)) END;
$$;
REVOKE ALL ON FUNCTION public.fn_nf_parceiro_completar_itens(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_nf_parceiro_completar_itens(jsonb,jsonb) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.fn_consignado_nf_parceiro_pdf_gravar(p_parceiro_id uuid,p_nota jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_uid uuid := auth.uid(); v_cnpj text; v_num text; v_id uuid; v_s nfs_stage%ROWTYPE; v_it jsonb;
BEGIN
 IF v_uid IS NULL OR NOT usuario_tem_acao('acao.consignado_ciclo_fechar',v_uid) THEN
   RAISE EXCEPTION 'Sem permissão (acao.consignado_ciclo_fechar)' USING ERRCODE='42501'; END IF;
 SELECT regexp_replace(coalesce(cnpj,''),'\D','','g') INTO v_cnpj FROM parceiros_comerciais WHERE id=p_parceiro_id;
 IF v_cnpj IS NULL OR length(v_cnpj) <> 14 OR v_cnpj <> p_nota->>'cnpj_emitente' THEN RAISE EXCEPTION 'CNPJ emitente não corresponde ao parceiro selecionado'; END IF;
 v_num := nullif(p_nota->>'numero','');
 IF v_num IS NULL OR v_num !~ '^\d+$' OR coalesce(jsonb_typeof(p_nota->'itens'),'') <> 'array' THEN RAISE EXCEPTION 'NF inválida: número e itens obrigatórios'; END IF;
 IF jsonb_array_length(p_nota->'itens')=0 THEN RAISE EXCEPTION 'NF sem itens'; END IF;
 IF nullif(p_nota->>'chave_acesso','') IS NOT NULL AND (p_nota->>'chave_acesso') !~ '^\d{44}$' THEN RAISE EXCEPTION 'Chave de acesso inválida'; END IF;
 IF coalesce(p_nota->>'data_emissao','') !~ '^\d{4}-\d{2}-\d{2}$' OR nullif(p_nota->>'natureza_operacao','') IS NULL OR (p_nota->>'valor_total')::numeric < 0 THEN RAISE EXCEPTION 'NF incompleta'; END IF;
 FOR v_it IN SELECT * FROM jsonb_array_elements(p_nota->'itens') LOOP
   IF nullif(v_it->>'codigo','') IS NULL OR (v_it->>'quantidade') IS NULL OR (v_it->>'quantidade')::numeric <= 0
      OR (v_it->>'valor_unitario') IS NULL OR (v_it->>'valor_unitario')::numeric < 0 OR (v_it->>'valor_total') IS NULL OR (v_it->>'valor_total')::numeric < 0
      OR (nullif(v_it->>'ean','') IS NOT NULL AND (v_it->>'ean') !~ '^\d{8,14}$') THEN RAISE EXCEPTION 'Item da NF inválido'; END IF;
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended('nf-parceiro:'||v_cnpj||':'||coalesce(nullif(ltrim(v_num,'0'),''),'0'),0));
 SELECT * INTO v_s FROM nfs_stage WHERE regexp_replace(coalesce(fornecedor_cnpj,''),'\D','','g')=v_cnpj
   AND coalesce(nullif(ltrim(nf_numero,'0'),''),'0')=coalesce(nullif(ltrim(v_num,'0'),''),'0')
   AND tipo_documento='nfe' AND status NOT IN ('descartada','duplicata') ORDER BY created_at,id LIMIT 1 FOR UPDATE;
 IF v_s.id IS NOT NULL THEN
   IF v_s.parceiro_id IS NOT NULL AND v_s.parceiro_id <> p_parceiro_id THEN RAISE EXCEPTION 'NF já vinculada a outro parceiro'; END IF;
   UPDATE nfs_stage SET itens=fn_nf_parceiro_completar_itens(itens,p_nota->'itens'), parceiro_id=coalesce(parceiro_id,p_parceiro_id)
    WHERE id=v_s.id AND (itens IS DISTINCT FROM fn_nf_parceiro_completar_itens(itens,p_nota->'itens') OR parceiro_id IS NULL);
   RETURN jsonb_build_object('ok',true,'id',v_s.id,'ja_existia',true);
 END IF;
 INSERT INTO nfs_stage(fonte,tipo_documento,nf_numero,nf_serie,nf_data_emissao,nf_chave_acesso,fornecedor_cnpj,fornecedor_razao_social,parceiro_id,status,valor,natureza_operacao,itens,descricao,criada_por,tem_xml_obrigatorio)
 SELECT 'pdf_parceiro','nfe',v_num,p_nota->>'serie',(p_nota->>'data_emissao')::date,nullif(p_nota->>'chave_acesso',''),v_cnpj,pc.razao_social,p_parceiro_id,'nao_vinculada',
   (p_nota->>'valor_total')::numeric,p_nota->>'natureza_operacao',p_nota->'itens','NF '||v_num||' · PDF do parceiro',v_uid,true
 FROM parceiros_comerciais pc WHERE pc.id=p_parceiro_id RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'id',v_id,'ja_existia',false);
END $$;
REVOKE ALL ON FUNCTION public.fn_consignado_nf_parceiro_pdf_gravar(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_consignado_nf_parceiro_pdf_gravar(uuid,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.fn_nfs_stage_inserir_qive(p_fonte text,p_tipo_documento text,p_nf_chave_acesso text,p_nf_numero text,p_nf_serie text,p_nf_data_emissao date,p_fornecedor_cnpj text,p_fornecedor_razao_social text,p_valor numeric,p_natureza_operacao text,p_fin_nfe integer,p_nf_referenciada_chave text,p_itens jsonb,p_descricao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_id uuid; v_ja uuid; v_cnpj text := nullif(regexp_replace(coalesce(p_fornecedor_cnpj,''),'\D','','g'),''); v_s nfs_stage%ROWTYPE;
BEGIN
 IF p_nf_chave_acesso IS NULL OR btrim(p_nf_chave_acesso)='' THEN RETURN jsonb_build_object('ok',false,'erro','chave de acesso ausente'); END IF;
 IF p_tipo_documento='nfe' AND v_cnpj IS NOT NULL AND p_nf_numero IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('nf-parceiro:'||v_cnpj||':'||coalesce(nullif(ltrim(p_nf_numero,'0'),''),'0'),0));
 END IF;
 SELECT id INTO v_ja FROM nfs_stage WHERE nf_chave_acesso=p_nf_chave_acesso AND status <> ALL(ARRAY['descartada','duplicata']) ORDER BY created_at,id LIMIT 1;
 IF v_ja IS NOT NULL THEN
   UPDATE nfs_stage SET itens=fn_nf_parceiro_completar_itens(itens,p_itens)
    WHERE id=v_ja AND fonte='pdf_parceiro' AND itens IS DISTINCT FROM fn_nf_parceiro_completar_itens(itens,p_itens);
   RETURN jsonb_build_object('ok',true,'ja_existia',true,'id',v_ja);
 END IF;
 IF p_tipo_documento='nfe' AND v_cnpj IS NOT NULL AND p_nf_numero IS NOT NULL THEN
   SELECT * INTO v_s FROM nfs_stage WHERE fonte='pdf_parceiro' AND tipo_documento='nfe'
     AND regexp_replace(coalesce(fornecedor_cnpj,''),'\D','','g')=v_cnpj
     AND coalesce(nullif(ltrim(nf_numero,'0'),''),'0')=coalesce(nullif(ltrim(p_nf_numero,'0'),''),'0')
     AND status <> ALL(ARRAY['descartada','duplicata']) ORDER BY created_at,id LIMIT 1 FOR UPDATE;
   IF v_s.id IS NOT NULL THEN
     IF v_s.nf_chave_acesso IS NOT NULL AND v_s.nf_chave_acesso <> p_nf_chave_acesso THEN RAISE EXCEPTION 'Chave Qive diverge da NF PDF existente'; END IF;
     UPDATE nfs_stage SET nf_chave_acesso=p_nf_chave_acesso, itens=fn_nf_parceiro_completar_itens(itens,p_itens),
       fin_nfe=coalesce(fin_nfe,p_fin_nfe),nf_referenciada_chave=coalesce(nf_referenciada_chave,p_nf_referenciada_chave)
       WHERE id=v_s.id;
     RETURN jsonb_build_object('ok',true,'ja_existia',true,'id',v_s.id);
   END IF;
 END IF;
 INSERT INTO nfs_stage(fonte,tipo_documento,nf_chave_acesso,nf_numero,nf_serie,nf_data_emissao,fornecedor_cnpj,fornecedor_razao_social,valor,natureza_operacao,fin_nfe,nf_referenciada_chave,itens,descricao,tem_xml_obrigatorio)
 VALUES(p_fonte,p_tipo_documento,p_nf_chave_acesso,p_nf_numero,p_nf_serie,p_nf_data_emissao,v_cnpj,p_fornecedor_razao_social,p_valor,p_natureza_operacao,p_fin_nfe,p_nf_referenciada_chave,p_itens,p_descricao,true) RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'ja_existia',false,'id',v_id);
EXCEPTION WHEN unique_violation THEN
 RETURN jsonb_build_object('ok',true,'ja_existia',true,'erro_detalhe',SQLERRM);
WHEN OTHERS THEN RETURN jsonb_build_object('ok',false,'erro',SQLERRM,'sqlstate',SQLSTATE);
END $$;