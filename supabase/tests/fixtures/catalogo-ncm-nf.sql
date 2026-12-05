CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION usuario_tem_acao(text) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.permitido',true),'false')='true' AND $1='acao.produto_importar_planilha_cadastro' $$;
SET test.uid='10000000-0000-0000-0000-000000000001';
SET test.permitido='true';
CREATE TABLE sncf_produtos(sku text PRIMARY KEY,cod_cadastro text,ncm text,fase text);
CREATE TABLE nf_teste(sku text,nf_numero text,ncm_nf text);
CREATE TABLE divergencia_regra(slug text PRIMARY KEY,ativo boolean);
INSERT INTO divergencia_regra VALUES('sncf_ncm_diverge_nf',true);
INSERT INTO sncf_produtos VALUES('TESTE','01878','3924.10.00','ativo'),('OUTRO','00001','1111.11.11','ativo');
INSERT INTO nf_teste VALUES('TESTE','56600','3923.30.90');
CREATE VIEW vw_nf_cadastro_confronto AS
 SELECT p.sku,p.cod_cadastro,p.ncm AS ncm_cadastro,p.fase,n.nf_numero,n.ncm_nf,
 CASE WHEN n.ncm_nf=p.ncm THEN 'igual' ELSE 'diverge' END AS situacao
 FROM sncf_produtos p JOIN nf_teste n USING(sku);
CREATE VIEW vw_conciliacao_fila_todas WITH(security_invoker=true) AS
 WITH ramo14 AS (
 SELECT c_1.sku,c_1.nf_numero,c_1.ncm_nf,c_1.ncm_cadastro,'sncf_ncm_diverge_nf'::text AS regra
 FROM vw_nf_cadastro_confronto c_1
 WHERE c_1.situacao = 'diverge'::text AND (c_1.fase = ANY (ARRAY['ativo'::text, 'pre_venda'::text]))
 ), outro_ramo AS (SELECT sku,''::text nf_numero,''::text ncm_nf,ncm ncm_cadastro,'outra_regra'::text regra FROM sncf_produtos WHERE sku='OUTRO')
 SELECT * FROM ramo14 UNION ALL SELECT * FROM outro_ramo;
CREATE MATERIALIZED VIEW mv_conciliacao_fila AS SELECT * FROM vw_conciliacao_fila_todas;
CREATE UNIQUE INDEX mv_teste_idx ON mv_conciliacao_fila(sku,regra);
CREATE SEQUENCE conciliacao_fila_evento_seq;
CREATE FUNCTION fn_conciliacao_fila_marcar() RETURNS bigint LANGUAGE sql AS $$ SELECT nextval('public.conciliacao_fila_evento_seq') $$;
CREATE FUNCTION fn_trg_conciliacao_fila_marcar() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('public.conciliacao_fila_evento_seq'); RETURN NULL; END $$;
GRANT USAGE ON SCHEMA public TO authenticated;
