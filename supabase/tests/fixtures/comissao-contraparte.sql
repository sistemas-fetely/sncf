CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE TABLE parceiros_comerciais(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz DEFAULT now(),tipo text DEFAULT 'pj',tipo_pessoa text DEFAULT 'PJ',cnpj text,cpf text,razao_social text NOT NULL,ativo boolean DEFAULT true);
CREATE TABLE vendedores(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tipo text,nome_exibicao text,email_contato text,documento text,parceiro_comercial_id uuid REFERENCES parceiros_comerciais(id));
CREATE TABLE comissao_extrato(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),vendedor_id uuid REFERENCES vendedores(id),competencia date,competencia_apuracao date,valor_total numeric,pagar_ate date,transportado_para_extrato_id uuid,cpr_id uuid,cpr_em timestamptz,sequencia int);
CREATE TABLE nfs_stage(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fornecedor_cnpj text,fornecedor_razao_social text,nf_chave_acesso text,tipo_documento text,status text DEFAULT 'nao_vinculada',nf_numero text,nf_data_emissao date,valor numeric,xml_storage_path text,conta_pagar_id uuid);
CREATE TABLE comissao_documento_fiscal(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),extrato_id uuid REFERENCES comissao_extrato(id),vendedor_id uuid REFERENCES vendedores(id),tipo_documento text,numero text,data_emissao date,valor numeric,valor_esperado numeric,arquivo_path text,origem text,status text,enviado_em timestamptz DEFAULT now(),enviado_por uuid,decidido_em timestamptz,decidido_por uuid,motivo_decisao text,nfs_stage_id uuid REFERENCES nfs_stage(id));
CREATE TABLE audit_log(user_id uuid,acao text,tabela text,registro_id text,dados_antes jsonb,dados_depois jsonb,justificativa text);
CREATE TABLE chamado_fila(id uuid DEFAULT gen_random_uuid(),codigo text,ativo boolean DEFAULT true);
CREATE TABLE demanda_assunto(id uuid DEFAULT gen_random_uuid(),codigo text UNIQUE,nome text,descricao text,cadeira_id uuid,camada_esperada text,fila_id uuid,entidade_tipo_exigida text,ordem int,ativo boolean DEFAULT true);
CREATE TABLE demanda_assunto_variacao(id uuid DEFAULT gen_random_uuid(),assunto_id uuid,codigo text UNIQUE,nome text,descricao text,ordem int,ativo boolean DEFAULT true);
CREATE TABLE chamado(tipo_legado text,tipo text,detalhe text,criado_por uuid,assunto_id uuid,variacao_id uuid,cadeira_atual_id uuid,camada text,status text,entidade_tipo text,entidade_id uuid,entidade_ref text,origem_regra_slug text,data_alvo date);
CREATE TABLE plano_contas(id uuid DEFAULT gen_random_uuid(),codigo text,ativo boolean DEFAULT true);
CREATE TABLE contas_pagar_receber(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tipo text,descricao text,valor numeric,data_vencimento date,status text,plano_contas_id uuid,parceiro_id uuid,origem text,competencia date,nf_aplicavel boolean,nf_aplicavel_motivo text);
CREATE TABLE contas_pagar_documentos(conta_pagar_id uuid,tipo text,nome_arquivo text,storage_path text,uploaded_por uuid);
INSERT INTO plano_contas(codigo) VALUES('02.08'); INSERT INTO chamado_fila(codigo) VALUES('pagamento_cobranca');
CREATE OR REPLACE FUNCTION public.fn_comissao_gerar_cpr(p_extrato_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; d record; v_parceiro uuid; v_plano uuid; v_cpr uuid; v_nome text; v_xml text;
BEGIN
  SELECT * INTO e FROM comissao_extrato WHERE id = p_extrato_id FOR UPDATE;
  IF e.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Extrato nao encontrado.'); END IF;
  IF e.cpr_id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'ja_gerado', true, 'cpr_id', e.cpr_id); END IF;

  -- SALDO-ABERTO-TRANSPORTA (04/11/2026)
  IF e.transportado_para_extrato_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Extrato transportado como saldo anterior para o extrato seguinte. O titulo nasce la.');
  END IF;

  IF e.valor_total = 0 THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'Extrato zerado nesta competencia (estornos consumiram o liberado). Nao ha titulo a pagar.');
  END IF;

  SELECT v.parceiro_comercial_id, v.nome_exibicao INTO v_parceiro, v_nome FROM vendedores v WHERE v.id = e.vendedor_id;
  IF v_parceiro IS NULL THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'BLOQUEADO: ' || v_nome || ' nao tem contraparte em parceiros_comerciais. Sem contraparte nao ha titulo a pagar.',
      'acao', 'Vincular a contraparte na ficha do representante.');
  END IF;

  -- NF/RPA conferida e obrigatoria: sem documento fiscal, o dia 15 pagaria no escuro
  SELECT * INTO d FROM comissao_documento_fiscal
   WHERE extrato_id = e.id AND status = 'conferido' ORDER BY enviado_em DESC LIMIT 1;
  IF d.id IS NULL THEN
    RETURN jsonb_build_object('ok', false,
      'erro', 'BLOQUEADO: ' || v_nome || ' ainda nao tem NF de servico ou RPA conferida para ' || to_char(e.competencia,'MM/YYYY') || '.',
      'acao', CASE
        WHEN EXISTS (SELECT 1 FROM comissao_documento_fiscal WHERE extrato_id = e.id AND status = 'divergente')
          THEN 'Ha documento com valor divergente aguardando decisao na aba Extrato mensal.'
        ELSE 'Aguardar o envio pelo portal ou registrar o documento recebido por e-mail.' END);
  END IF;

  SELECT id INTO v_plano FROM plano_contas WHERE codigo = '02.08' AND ativo;
  IF v_plano IS NULL THEN RAISE EXCEPTION 'FAIL-LOUD: conta 02.08 (Comissoes sobre Vendas) nao encontrada ou inativa'; END IF;

  INSERT INTO contas_pagar_receber (tipo, descricao, valor, data_vencimento, status, plano_contas_id,
                                    parceiro_id, origem, competencia, nf_aplicavel, nf_aplicavel_motivo)
  VALUES ('pagar',
          'Comissao de representacao comercial - ' || v_nome || ' - competencia ' || to_char(e.competencia,'MM/YYYY')
            || ' - ' || CASE d.tipo_documento WHEN 'rpa' THEN 'RPA ' ELSE 'NF ' END || d.numero,
          e.valor_total, e.pagar_ate, 'aberto', v_plano, v_parceiro, 'comissao_representante', e.competencia,
          true, CASE d.tipo_documento WHEN 'rpa' THEN 'RPA ' ELSE 'NF de servico ' END || d.numero || ' conferida')
  RETURNING id INTO v_cpr;

  IF d.arquivo_path IS NOT NULL THEN
    INSERT INTO contas_pagar_documentos (conta_pagar_id, tipo, nome_arquivo, storage_path, uploaded_por)
    VALUES (v_cpr, CASE d.tipo_documento WHEN 'rpa' THEN 'recibo' ELSE 'nf' END,
            regexp_replace(d.arquivo_path, '^.*/', ''), 'comissao-documento-fiscal/' || d.arquivo_path, d.enviado_por);
  END IF;

  -- COMISSAO-NF-STAGE (03/11/2026): NF capturada no NF Stage fica vinculada ao titulo e o XML vai anexado
  IF d.nfs_stage_id IS NOT NULL THEN
    SELECT xml_storage_path INTO v_xml FROM nfs_stage WHERE id = d.nfs_stage_id;
    IF v_xml IS NOT NULL AND d.arquivo_path IS NULL THEN
      INSERT INTO contas_pagar_documentos (conta_pagar_id, tipo, nome_arquivo, storage_path, uploaded_por)
      VALUES (v_cpr, 'nf', regexp_replace(v_xml, '^.*/', ''), 'contabil/' || v_xml, NULL);
    END IF;
    UPDATE nfs_stage SET conta_pagar_id = v_cpr
     WHERE id = d.nfs_stage_id AND conta_pagar_id IS NULL;
  END IF;

  UPDATE comissao_extrato SET cpr_id = v_cpr, cpr_em = now() WHERE id = p_extrato_id;

  RETURN jsonb_build_object('ok', true, 'cpr_id', v_cpr, 'valor', e.valor_total, 'vencimento', e.pagar_ate,
    'representante', v_nome, 'documento', d.tipo_documento || ' ' || d.numero,
    'nota', 'Titulo aberto na conta 02.08 com o documento fiscal anexado.');
END; $function$;
