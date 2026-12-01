CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION usuario_tem_acao(text,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.permitido',true),'false')::boolean $$;
CREATE TABLE parceiros_comerciais(id uuid PRIMARY KEY,cnpj text,razao_social text);
CREATE TABLE nfs_stage(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz DEFAULT now(),fonte text,tipo_documento text,nf_numero text,nf_serie text,nf_data_emissao date,nf_chave_acesso text,fornecedor_cnpj text,fornecedor_razao_social text,parceiro_id uuid,status text DEFAULT 'nao_vinculada',valor numeric,natureza_operacao text,itens jsonb,descricao text,criada_por uuid,tem_xml_obrigatorio boolean,fin_nfe int,nf_referenciada_chave text);
INSERT INTO parceiros_comerciais VALUES('10000000-0000-0000-0000-000000000001','12345678000190','Parceiro teste');
SET test.uid='20000000-0000-0000-0000-000000000001'; SET test.permitido='true';
