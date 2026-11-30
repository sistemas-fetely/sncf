SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_comissao_emitente_chave(p_arquivo_path text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog AS $fn$
 WITH chaves AS (
  SELECT (regexp_matches(regexp_replace(p_arquivo_path, '^.*/', ''), '(^|[^0-9])([0-9]{50})(?=[^0-9]|$)', 'g'))[2] AS chave
 ), unica AS (SELECT min(chave) AS chave FROM chaves HAVING count(*)=1)
 SELECT CASE substring(chave FROM 9 FOR 1)
  WHEN '2' THEN nullif(substring(chave FROM 10 FOR 14),'00000000000000')
  WHEN '1' THEN CASE WHEN substring(chave FROM 10 FOR 3)='000' THEN nullif(substring(chave FROM 13 FOR 11),'00000000000') END
 END FROM unica;
$fn$;
REVOKE ALL ON FUNCTION public.fn_comissao_emitente_chave(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_comissao_emitente_chave(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_comissao_resolver_contraparte(p_documento_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog SET lock_timeout = '3s' AS $fn$
DECLARE d record; v record; n record; parceiro uuid; emitente text; nome text; cadastrado text; resultado text; antes jsonb; resposta jsonb; contexto text;
BEGIN
 SELECT * INTO d FROM public.comissao_documento_fiscal WHERE id=p_documento_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Documento de comissão não encontrado.'; END IF;
 -- Serialize different documents for one statement using the existing title RPC lock.
 PERFORM 1 FROM public.comissao_extrato WHERE id=d.extrato_id AND vendedor_id=d.vendedor_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Documento de comissão não pertence ao extrato indicado.'; END IF;
 SELECT * INTO d FROM public.comissao_documento_fiscal WHERE id=p_documento_id FOR UPDATE;
 IF d.status<>'conferido' THEN RAISE EXCEPTION 'A contraparte só pode ser resolvida na conferência do documento.'; END IF;
 SELECT * INTO v FROM public.vendedores WHERE id=d.vendedor_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Representante do documento não encontrado.'; END IF;
 antes:=jsonb_build_object('parceiro_comercial_id',v.parceiro_comercial_id,'documento',v.documento);
 IF d.origem='nf_stage' THEN
  IF d.nfs_stage_id IS NULL THEN RAISE EXCEPTION 'NF Stage sem vínculo no momento da conferência.'; END IF;
  SELECT * INTO n FROM public.nfs_stage WHERE id=d.nfs_stage_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NF Stage do documento não encontrada.'; END IF;
  emitente:=nullif(regexp_replace(coalesce(n.fornecedor_cnpj,''),'[^0-9]','','g'),'');
  nome:=nullif(btrim(n.fornecedor_razao_social),'');
  IF emitente IS NULL THEN emitente:=public.fn_comissao_emitente_chave(n.nf_chave_acesso); END IF;
 ELSIF d.origem='portal' THEN
  emitente:=public.fn_comissao_emitente_chave(d.arquivo_path);
 END IF;
 -- No synchronous, transaction-safe PDF extractor exists in this database.
 IF length(coalesce(emitente,'')) NOT IN (11,14) OR emitente ~ '^0+$' THEN emitente:=NULL; END IF;
 IF emitente IS NULL THEN
  resultado:='sem_emitente';
  resposta:=jsonb_build_object('ok',false,'resultado',resultado,'origem','contraparte_pela_nf');
 ELSIF v.parceiro_comercial_id IS NOT NULL THEN
  SELECT nullif(regexp_replace(coalesce(nullif(cnpj,''),cpf,''),'[^0-9]','','g'),'') INTO cadastrado
  FROM public.parceiros_comerciais WHERE id=v.parceiro_comercial_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contraparte cadastrada não encontrada.'; END IF;
  IF emitente IS DISTINCT FROM cadastrado THEN
   resultado:='divergente';
   UPDATE public.comissao_documento_fiscal SET status='divergente',decidido_em=now(),
    motivo_decisao=format('Emitente da NF (%s) difere da contraparte cadastrada (%s)',emitente,coalesce(cadastrado,'sem documento'))
   WHERE id=p_documento_id;
   resposta:=jsonb_build_object('ok',false,'divergente',true,'resultado',resultado,'emitente',emitente,'contraparte',cadastrado,'origem','contraparte_pela_nf');
  ELSE
   resultado:='conferida';
   resposta:=jsonb_build_object('ok',true,'resultado',resultado,'parceiro_id',v.parceiro_comercial_id,'emitente',emitente,'origem','contraparte_pela_nf');
  END IF;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('contraparte_pela_nf:'||emitente,0));
  SELECT id INTO parceiro FROM public.parceiros_comerciais
   WHERE regexp_replace(coalesce(cnpj,''),'[^0-9]','','g')=emitente
      OR regexp_replace(coalesce(cpf,''),'[^0-9]','','g')=emitente
   ORDER BY created_at,id LIMIT 1;
  resultado:='vinculada';
  IF parceiro IS NULL THEN
   INSERT INTO public.parceiros_comerciais(tipo,tipo_pessoa,cnpj,razao_social,ativo)
   VALUES(CASE length(emitente) WHEN 11 THEN 'pf' ELSE 'pj' END,
    CASE length(emitente) WHEN 11 THEN 'PF' ELSE 'PJ' END,emitente,coalesce(nome,v.nome_exibicao),true)
   RETURNING id INTO parceiro;
   resultado:='criada_e_vinculada';
  END IF;
  contexto:=current_setting('sncf.comissao_resolvendo_contraparte',true);
  PERFORM set_config('sncf.comissao_resolvendo_contraparte','1',true);
  UPDATE public.vendedores SET parceiro_comercial_id=parceiro,documento=emitente WHERE id=v.id;
  PERFORM set_config('sncf.comissao_resolvendo_contraparte',coalesce(contexto,''),true);
  resposta:=jsonb_build_object('ok',true,'resultado',resultado,'parceiro_id',parceiro,'emitente',emitente,'origem','contraparte_pela_nf');
 END IF;
 INSERT INTO public.audit_log(user_id,acao,tabela,registro_id,dados_antes,dados_depois,justificativa)
 VALUES(coalesce(d.decidido_por,d.enviado_por,auth.uid()),'contraparte_pela_nf','vendedores',v.id::text,antes,
  resposta||jsonb_build_object('documento_id',d.id,'extrato_id',d.extrato_id),
  'Resolução da contraparte pelo emitente na conferência da NF de comissão.');
 RETURN resposta;
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_comissao_resolver_contraparte(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_comissao_resolver_contraparte(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._fn_comissao_documento_gravar(p_extrato_id uuid, p_vendedor_id uuid, p_tipo text, p_numero text, p_data_emissao date, p_valor numeric, p_arquivo_path text, p_origem text, p_user uuid, p_nfs_stage_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog SET lock_timeout='3s' AS $function$
DECLARE e record; v_id uuid; v_status text; v_substituido int; v_motivo text;
BEGIN
 SELECT * INTO e FROM comissao_extrato WHERE id=p_extrato_id FOR UPDATE;
 IF e.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Extrato nao encontrado.'); END IF;
 IF e.vendedor_id<>p_vendedor_id THEN RETURN jsonb_build_object('ok',false,'erro','Este extrato nao pertence a este representante.'); END IF;
 IF e.valor_total=0 THEN RETURN jsonb_build_object('ok',false,'erro','Extrato com valor zero nesta competencia: nao ha documento a emitir.'); END IF;
 IF e.cpr_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','O pagamento deste extrato ja foi lancado. Fale com o financeiro para substituir o documento.'); END IF;
 IF e.transportado_para_extrato_id IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','Este valor foi transportado para o extrato seguinte. Emita o documento pelo valor do extrato atual.'); END IF;
 IF p_tipo NOT IN ('nf_servico','rpa') THEN RETURN jsonb_build_object('ok',false,'erro','Tipo de documento deve ser nf_servico ou rpa.'); END IF;
 IF coalesce(trim(p_numero),'')='' THEN RETURN jsonb_build_object('ok',false,'erro','Informe o numero do documento.'); END IF;
 IF p_valor IS NULL OR p_valor<=0 THEN RETURN jsonb_build_object('ok',false,'erro','Informe o valor do documento.'); END IF;
 IF p_data_emissao IS NULL OR p_data_emissao>current_date THEN RETURN jsonb_build_object('ok',false,'erro','Data de emissao invalida.'); END IF;
 UPDATE comissao_documento_fiscal SET status='substituido' WHERE extrato_id=p_extrato_id AND status IN ('recebido','conferido','divergente');
 GET DIAGNOSTICS v_substituido=ROW_COUNT;
 v_status:=CASE WHEN abs(p_valor-e.valor_total)<=0.01 THEN 'conferido' ELSE 'divergente' END;
 INSERT INTO comissao_documento_fiscal(extrato_id,vendedor_id,tipo_documento,numero,data_emissao,valor,valor_esperado,nfs_stage_id,arquivo_path,origem,status,enviado_por,decidido_em,motivo_decisao)
 VALUES(p_extrato_id,p_vendedor_id,p_tipo,trim(p_numero),p_data_emissao,p_valor,e.valor_total,p_nfs_stage_id,p_arquivo_path,p_origem,v_status,p_user,
  CASE WHEN v_status='conferido' THEN now() END,CASE WHEN v_status='conferido' THEN 'Conferido automaticamente: valor igual ao extrato.' END)
 RETURNING id INTO v_id;
 SELECT status,motivo_decisao INTO v_status,v_motivo FROM public.comissao_documento_fiscal WHERE id=v_id;
 RETURN jsonb_build_object('ok',true,'documento_id',v_id,'status',v_status,'valor_informado',p_valor,'valor_esperado',e.valor_total,
  'diferenca',round(p_valor-e.valor_total,2),'substituiu_anterior',v_substituido>0,
  'mensagem',CASE WHEN v_status='conferido' THEN 'Documento recebido e conferido. O pagamento segue o prazo normal.'
   ELSE coalesce(v_motivo,'Documento recebido, mas o valor difere do extrato. O financeiro vai analisar antes do pagamento.') END);
END; $function$;
REVOKE ALL ON FUNCTION public._fn_comissao_documento_gravar(uuid,uuid,text,text,date,numeric,text,text,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._fn_comissao_documento_gravar(uuid,uuid,text,text,date,numeric,text,text,uuid,uuid) TO service_role;

-- Keep the existing nine-argument API; NF Stage supplies its link before INSERT through the overload.
CREATE OR REPLACE FUNCTION public._fn_comissao_documento_gravar(p_extrato_id uuid,p_vendedor_id uuid,p_tipo text,p_numero text,p_data_emissao date,p_valor numeric,p_arquivo_path text,p_origem text,p_user uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $fn$
 SELECT public._fn_comissao_documento_gravar(p_extrato_id,p_vendedor_id,p_tipo,p_numero,p_data_emissao,p_valor,p_arquivo_path,p_origem,p_user,NULL::uuid);
$fn$;

CREATE OR REPLACE FUNCTION public.fn_comissao_casar_nf(p_nfs_stage_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $function$
DECLARE n record; v record; e record; doc_exist uuid; r jsonb;
BEGIN
 SELECT * INTO n FROM nfs_stage WHERE id=p_nfs_stage_id;
 IF n.id IS NULL OR n.tipo_documento<>'nfse' OR n.status IN ('descartada','duplicata') OR coalesce(n.valor,0)<=0 OR n.fornecedor_cnpj IS NULL THEN
  RETURN jsonb_build_object('ok',true,'resultado','nao_se_aplica');
 END IF;
 SELECT vd.id,vd.nome_exibicao INTO v FROM vendedores vd JOIN parceiros_comerciais pc ON pc.id=vd.parceiro_comercial_id
 WHERE vd.tipo='representante' AND regexp_replace(coalesce(pc.cnpj,''),'\D','','g')=regexp_replace(n.fornecedor_cnpj,'\D','','g') LIMIT 1;
 IF v.id IS NULL THEN RETURN jsonb_build_object('ok',true,'resultado','nao_e_representante'); END IF;
 IF EXISTS(SELECT 1 FROM comissao_documento_fiscal WHERE nfs_stage_id=n.id AND status<>'substituido') THEN RETURN jsonb_build_object('ok',true,'resultado','ja_casada'); END IF;
 SELECT * INTO e FROM comissao_extrato x WHERE x.vendedor_id=v.id AND x.cpr_id IS NULL AND x.valor_total>0 AND x.transportado_para_extrato_id IS NULL
 ORDER BY (abs(x.valor_total-n.valor)<=0.01) DESC,x.competencia DESC,x.sequencia DESC NULLS LAST LIMIT 1;
 IF e.id IS NULL THEN RETURN jsonb_build_object('ok',true,'resultado','sem_extrato_aberto','representante',v.nome_exibicao); END IF;
 SELECT id INTO doc_exist FROM comissao_documento_fiscal WHERE extrato_id=e.id AND status IN ('recebido','conferido','divergente')
 AND ltrim(numero,'0')=ltrim(coalesce(n.nf_numero,''),'0') AND nfs_stage_id IS NULL LIMIT 1;
 IF doc_exist IS NOT NULL THEN
  UPDATE comissao_documento_fiscal SET nfs_stage_id=n.id WHERE id=doc_exist;
  RETURN jsonb_build_object('ok',true,'resultado','ja_registrada','documento_id',doc_exist);
 END IF;
 r:=public._fn_comissao_documento_gravar(e.id,v.id,'nf_servico',coalesce(n.nf_numero,right(n.nf_chave_acesso,9)),n.nf_data_emissao,n.valor,NULL,'nf_stage',NULL,n.id);
 IF (r->>'ok')::boolean THEN UPDATE comissao_documento_fiscal SET nfs_stage_id=n.id WHERE id=(r->>'documento_id')::uuid; END IF;
 RETURN r||jsonb_build_object('resultado',CASE WHEN (r->>'ok')::boolean THEN 'casada' ELSE 'recusada_pelo_motor' END,'extrato_id',e.id,'representante',v.nome_exibicao);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_comissao_documento_decidir(p_documento_id uuid,p_decisao text,p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $function$
DECLARE d record;
BEGIN
 IF p_decisao NOT IN ('aceitar','recusar') THEN RAISE EXCEPTION 'FAIL-LOUD: decisao deve ser aceitar ou recusar, veio %',p_decisao; END IF;
 SELECT * INTO d FROM comissao_documento_fiscal WHERE id=p_documento_id FOR UPDATE;
 IF d.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','Documento nao encontrado.'); END IF;
 IF d.status NOT IN ('recebido','divergente') THEN RETURN jsonb_build_object('ok',false,'erro','Documento ja decidido (status: '||d.status||').'); END IF;
 IF length(btrim(coalesce(p_motivo,'')))<10 THEN RETURN jsonb_build_object('ok',false,'erro','Motivo obrigatorio, minimo 10 caracteres.'); END IF;
 UPDATE comissao_documento_fiscal SET status=CASE WHEN p_decisao='aceitar' THEN 'conferido' ELSE 'recusado' END,
 decidido_em=now(),decidido_por=auth.uid(),motivo_decisao=btrim(p_motivo) WHERE id=p_documento_id;
 SELECT * INTO d FROM public.comissao_documento_fiscal WHERE id=p_documento_id;
 IF p_decisao='aceitar' AND d.status='divergente' THEN RETURN jsonb_build_object('ok',false,'status',d.status,'erro',d.motivo_decisao); END IF;
 RETURN jsonb_build_object('ok',true,'decisao',p_decisao,'nota',CASE WHEN p_decisao='aceitar'
 THEN 'Documento aceito apesar da diferenca. O titulo a pagar pode ser gerado.' ELSE 'Documento recusado. O representante precisa enviar um novo.' END);
END; $function$;

-- Suppress historical NF scans only during automatic issuer binding; manual binding is unchanged.
CREATE OR REPLACE FUNCTION public.fn_trg_vendedor_pj_casar_comissao()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $function$
DECLARE s record;
BEGIN
 IF current_setting('sncf.comissao_resolvendo_contraparte',true)='1' THEN RETURN NULL; END IF;
 IF NEW.tipo='representante' AND NEW.parceiro_comercial_id IS NOT NULL AND NEW.parceiro_comercial_id IS DISTINCT FROM OLD.parceiro_comercial_id THEN
  FOR s IN SELECT ns.id FROM public.nfs_stage ns JOIN public.parceiros_comerciais pc ON pc.id=NEW.parceiro_comercial_id
   WHERE ns.tipo_documento='nfse' AND regexp_replace(coalesce(ns.fornecedor_cnpj,''),'\D','','g')=regexp_replace(coalesce(pc.cnpj,''),'\D','','g')
   ORDER BY ns.nf_data_emissao
  LOOP PERFORM public.fn_comissao_casar_nf(s.id); END LOOP;
 END IF;
 RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_comissao_documento_automatizar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $function$
DECLARE r jsonb; v record; assunto uuid; variacao uuid; grupo uuid;
BEGIN
 IF NEW.status<>'conferido' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF; END IF;
 r:=public.fn_comissao_resolver_contraparte(NEW.id);
 IF (r->>'divergente')::boolean IS TRUE THEN RETURN NEW; END IF;
 IF (r->>'ok')::boolean IS TRUE THEN
  r:=public.fn_comissao_gerar_cpr(NEW.extrato_id);
  IF (r->>'ok')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Automação de comissão: %',coalesce(r->>'erro',r::text); END IF;
 ELSE
  IF r->>'resultado' IS DISTINCT FROM 'sem_emitente' THEN RAISE EXCEPTION 'Resolução de contraparte: %',r; END IF;
 END IF;
 IF (r->>'ok')::boolean IS TRUE THEN RETURN NEW; END IF;
 SELECT ven.nome_exibicao,ven.parceiro_comercial_id,e.competencia_apuracao,e.transportado_para_extrato_id,e.valor_total,e.cpr_id
 INTO v FROM public.comissao_extrato e JOIN public.vendedores ven ON ven.id=e.vendedor_id WHERE e.id=NEW.extrato_id;
 IF NOT FOUND OR v.transportado_para_extrato_id IS NOT NULL OR v.valor_total=0 OR r->>'resultado' IS DISTINCT FROM 'sem_emitente' THEN
  RAISE EXCEPTION 'Automação de comissão: %',coalesce(r->>'erro',r::text);
 END IF;
 IF EXISTS(SELECT 1 FROM public.chamado WHERE entidade_ref='comissao_extrato:'||NEW.extrato_id::text AND status NOT IN ('resolvido','fechado','cancelado')) THEN RETURN NEW; END IF;
 SELECT id INTO grupo FROM public.chamado_fila WHERE codigo='pagamento_cobranca' AND ativo;
 IF grupo IS NULL THEN RAISE EXCEPTION 'Grupo Pagamento & Cobrança não disponível para o chamado de comissão.'; END IF;
 INSERT INTO public.demanda_assunto(codigo,nome,descricao,cadeira_id,camada_esperada,fila_id,entidade_tipo_exigida,ordem)
 VALUES('comissao_representante_sem_contraparte','Representante sem contraparte','NF de comissão conferida sem parceiro comercial vinculado.','032c6b08-85ef-4cee-a628-e0c3a0210951','C1',grupo,'pessoa',0)
 ON CONFLICT(codigo) DO NOTHING;
 SELECT id INTO assunto FROM public.demanda_assunto WHERE codigo='comissao_representante_sem_contraparte' AND ativo AND cadeira_id='032c6b08-85ef-4cee-a628-e0c3a0210951' AND fila_id=grupo;
 IF assunto IS NULL THEN RAISE EXCEPTION 'Assunto Representante sem contraparte indisponível ou com responsável divergente.'; END IF;
 INSERT INTO public.demanda_assunto_variacao(assunto_id,codigo,nome,descricao,ordem)
 VALUES(assunto,'comissao_extrato_'||NEW.extrato_id::text,v.nome_exibicao||' · '||to_char(v.competencia_apuracao,'MM/YYYY'),'Identificar o emitente da NF e conferir a contraparte do representante para gerar o título deste extrato.',0)
 ON CONFLICT(codigo) DO NOTHING;
 SELECT id INTO variacao FROM public.demanda_assunto_variacao WHERE codigo='comissao_extrato_'||NEW.extrato_id::text AND assunto_id=assunto AND ativo;
 IF variacao IS NULL THEN RAISE EXCEPTION 'Variação do chamado de comissão não disponível.'; END IF;
 INSERT INTO public.chamado(tipo_legado,tipo,detalhe,criado_por,assunto_id,variacao_id,cadeira_atual_id,camada,status,entidade_tipo,entidade_id,entidade_ref,origem_regra_slug,data_alvo)
 VALUES('outro','requisicao','Emitente da NF ilegível: conferir o documento e a contraparte de '||v.nome_exibicao||' · competência '||to_char(v.competencia_apuracao,'MM/YYYY')||' para gerar o título. Extrato '||NEW.extrato_id::text,
 coalesce(NEW.decidido_por,NEW.enviado_por),assunto,variacao,'032c6b08-85ef-4cee-a628-e0c3a0210951','C1','novo','pessoa',NEW.vendedor_id,'comissao_extrato:'||NEW.extrato_id::text,'comissao_sem_contraparte_adm',(SELECT pagar_ate FROM public.comissao_extrato WHERE id=NEW.extrato_id));
 RETURN NEW;
END;
$function$;