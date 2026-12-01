import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler=(p:string)=>Deno.readTextFile(new URL(p,import.meta.url));
const DEV='00000000-0000-0000-0000-000000000001',NF='00000000-0000-0000-0000-000000000002',PED='00000000-0000-0000-0000-000000000003',SP='00000000-0000-0000-0000-000000000004',SC='00000000-0000-0000-0000-000000000005',NAT='00000000-0000-0000-0000-000000000006',NOVA='00000000-0000-0000-0000-000000000007',TOKEN='00000000-0000-0000-0000-000000000008';
async function preparar(){
 const db=new PGlite();
 await db.exec(await ler('./fixtures/refaturar-destinatario.sql'));
 await db.exec('BEGIN;'+await ler('../../drizzle/migrations/0148_refaturar_destinatario_escalar_pedido.sql')+'COMMIT;');
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${PED}'::uuid $$;
 CREATE FUNCTION usuario_tem_acao(text,uuid DEFAULT auth.uid()) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.permitido',true),'sim')='sim' $$;
 ALTER TABLE centro_distribuicao ADD nome text,ADD ativo boolean DEFAULT true,ADD ordem int;
 ALTER TABLE devolucao ADD destino_retorno uuid,ADD observacao text,ADD motivo_texto text,ADD criado_por uuid,ADD encerrado_em timestamptz,ADD encerrado_por uuid,ADD shopify_pedido_id text,ADD reenvio_xpm_anterior text;
 ALTER TABLE pedidos ADD estagio text,ADD nf_numero text,ADD nf_data timestamptz,ADD origem_centro_id uuid,ADD destino_centro_id uuid,ADD area_atual text,ADD xpm_expedicao_codigo text,ADD xpm_enviado_em timestamptz,ADD xpm_envio_erro text;
 ALTER TABLE nfs_emitidas ADD data_emissao timestamptz,ADD numero_pedido_loja text;
 ALTER TABLE pedido_eventos ADD operador_id uuid,ADD estagio_anterior text,ADD estagio_novo text;
 CREATE TABLE vw_estoque_centro(centro_id uuid,sku text,disponivel numeric);
 CREATE TABLE comissao_apuracao(nf_id uuid);
 CREATE TABLE xpm_pedido_fila_b2c(id uuid DEFAULT '${TOKEN}',nf_id uuid UNIQUE,shopify_id text,pedido_id uuid,status text);
 CREATE TABLE permissoes_catalogo(id uuid,slug text); CREATE TABLE acao_superficie(rota text,arquivo text,rotulo text,dispara text,guarda_atual text,risco text,permissao_id uuid,origem text,observacao text);
 CREATE FUNCTION confirmar_substituicao_nf(uuid,uuid,text,text,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"titulos_repontados":1}'::jsonb $$;
 INSERT INTO naturezas_operacao VALUES('${NAT}','venda','Venda');
 INSERT INTO centro_distribuicao(id,codigo,cnpj_emitente,loja_bling_id,nome) VALUES('${SC}','XPM-SC','63591078000229',2,'Armazém'),('${SP}','SITE-SP','63591078000148',3,'Matriz');
 INSERT INTO naturezas_operacao_cd VALUES('${NAT}',11,'B2C','XPM-SC'),('${NAT}',22,'B2C','SITE-SP');
 INSERT INTO pedidos(id,id_externo,canal,estagio,xpm_expedicao_codigo) VALUES('${PED}','SHP-TESTE','B2C','entregue','ANTIGA');
 INSERT INTO nfs_emitidas(id,numero,situacao,emitente_cnpj,raw,itens_json,valor_nota) VALUES('${NF}','ORIGINAL','cancelada','63591078000229','{"loja":{"id":2},"contato":{"nome":"Teste","numeroDocumento":"11122233344"}}','[{"codigo":"SKU","descricao":"Vela","quantidade":5,"valor":10,"ncm":"123","origem":0}]',50);
 INSERT INTO nfs_emitidas(id,numero,situacao,emitente_cnpj) VALUES('${NOVA}','NOVA','autorizada','63591078000148');
 INSERT INTO devolucao(id,numero,finalidade,desfecho,canal,status,pedido_id,nf_original_id,destino_retorno,nf_dev_status,endereco_reenvio,nf_sub_status,motivo_texto,criado_por) VALUES('${DEV}','DEV-TESTE','devolucao','reenvio','b2c','aguardando_retorno','${PED}','${NF}','${SP}','autorizada','{"logradouro":"Rua","numero":"1","bairro":"Centro","cidade":"Teste","uf":"SP","cep":"01001000"}',NULL,'motivo teste','${PED}');
 INSERT INTO vw_devolucao VALUES('${DEV}',5,5);
 INSERT INTO vw_estoque_centro VALUES('${SP}','SKU',-2);
 `);
 const migration=await Deno.readTextFile(Deno.env.get('REENVIO_MIGRATION')??new URL('../../drizzle/migrations/0149_reenvio_b2c_escolha_cd.sql',import.meta.url));
 await db.exec('BEGIN;'+migration+'COMMIT;');
 return db;
}
async function resultado(db:PGlite,sql:string){return (await db.query<{r:any}>(`SELECT ${sql} r`)).rows[0].r;}
async function caso(fn:(db:PGlite)=>Promise<void>){const db=await preparar();try{await fn(db);}finally{await db.close();}}
Deno.test('padrão destino retorno; sem destino usa emitente original; rascunho existente mantém emitente original',()=>caso(async db=>{
 assertEquals(await resultado(db,`fn_devolucao_reenvio_cd('${DEV}')`),'SITE-SP');
 await db.exec('UPDATE devolucao SET destino_retorno=NULL'); assertEquals(await resultado(db,`fn_devolucao_reenvio_cd('${DEV}')`),'XPM-SC');
 await db.exec(`UPDATE devolucao SET destino_retorno='${SP}',nf_sub_status='rascunho'`); assertEquals(await resultado(db,`fn_devolucao_reenvio_cd('${DEV}')`),'XPM-SC');
}));
Deno.test('saldo negativo é aviso; escolha grava CD, observação e evento',()=>caso(async db=>{
 const info=await resultado(db,`fn_devolucao_reenvio_cd_info('${DEV}')`); assertEquals(info.saldo,[{sku:'SKU',quantidade:5,disponivel:-2}]);
 await resultado(db,`fn_devolucao_reenvio_escolher_cd('${DEV}','SITE-SP')`);
 assertEquals((await db.query('SELECT centro_nf_nova FROM devolucao')).rows,[{centro_nf_nova:'SITE-SP'}]);
 assert((await db.query<{observacao:string}>('SELECT observacao FROM devolucao')).rows[0].observacao.includes('CD do reenvio'));
 assertEquals((await db.query('SELECT tipo_evento FROM pedido_eventos')).rows,[{tipo_evento:'alterado'}]);
}));
Deno.test('permissão ausente recusa escolha; CD inativo recusa',()=>caso(async db=>{
 await db.exec("SET test.permitido='nao'"); await assertRejects(()=>resultado(db,`fn_devolucao_reenvio_escolher_cd('${DEV}','SITE-SP')`),Error,'Sem permissão');
 await db.exec("SET test.permitido='sim'; UPDATE centro_distribuicao SET ativo=false WHERE codigo='SITE-SP'");
 await assertRejects(()=>resultado(db,`fn_devolucao_reenvio_escolher_cd('${DEV}','SITE-SP')`),Error,'CD não ativo');
}));
for(const status of ['rascunho','autorizada','gerando']) Deno.test(`${status} recusa troca de CD`,()=>caso(async db=>{
 await db.exec(`UPDATE devolucao SET nf_sub_status='${status}'`);
 await assertRejects(()=>resultado(db,`fn_devolucao_reenvio_escolher_cd('${DEV}','SITE-SP')`),Error,'NF de reenvio já');
}));
Deno.test('payload de reenvio usa CD escolhido, loja e natureza; registro fixa padrão',()=>caso(async db=>{
 await resultado(db,`fn_refaturar_nf_sub_registrar('${DEV}','gerando')`);
 assertEquals((await db.query('SELECT centro_nf_nova FROM devolucao')).rows,[{centro_nf_nova:'SITE-SP'}]);
 const p=await resultado(db,`fn_refaturar_dados_nf_substituta('${DEV}')`); assertEquals(p.centro,'SITE-SP');assertEquals(p.loja_bling_id,3);assertEquals(p.natureza_bling_id,22);
}));
for(const rota of ['mesa_sp','xpm']) Deno.test(`${rota}: roteamento correto, CD do pedido atualizado e sem duplicar fila/evento`,()=>caso(async db=>{
 const cod=rota==='mesa_sp'?'SITE-SP':'XPM-SC',cnpj=rota==='mesa_sp'?'63591078000148':'63591078000229',id=rota==='mesa_sp'?SP:SC;
 await db.exec(`UPDATE nfs_emitidas SET emitente_cnpj='${cnpj}' WHERE id='${NOVA}'; UPDATE devolucao SET centro_nf_nova='${cod}'`);
 assertEquals((await resultado(db,`fn_devolucao_reenvio_substituir('${DEV}','${NOVA}')`)).rota,rota);
 assertEquals((await db.query('SELECT estagio,origem_centro_id,destino_centro_id,xpm_expedicao_codigo FROM pedidos')).rows,[{estagio:rota==='mesa_sp'?'pre_separacao':'faturado',origem_centro_id:id,destino_centro_id:id,xpm_expedicao_codigo:null}]);
 assertEquals((await db.query('SELECT count(*)::int n FROM xpm_pedido_fila_b2c')).rows,[{n:rota==='xpm'?1:0}]);
 assertEquals((await db.query('SELECT status,reenvio_status FROM devolucao')).rows,[{status:rota==='mesa_sp'?'encerrada':'aguardando_retorno',reenvio_status:rota==='mesa_sp'?'concluido':'enviando'}]);
 assertEquals((await db.query('SELECT tipo_evento FROM pedido_eventos')).rows,[{tipo_evento:rota==='mesa_sp'?'roteado_mesa_sp':'devolucao'}]);
 assertEquals((await resultado(db,`fn_devolucao_reenvio_substituir('${DEV}','${NOVA}')`)).ja_roteado,true);
 assertEquals((await db.query('SELECT count(*)::int n FROM pedido_eventos')).rows,[{n:1}]);
}));
Deno.test('lease protege rascunho; falha mantém NF; só conclusão confirmada limpa e audita',()=>caso(async db=>{
 await db.exec("UPDATE devolucao SET nf_sub_status='rascunho',nf_sub_bling_id=123,nf_sub_numero='001206'");
 await resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','iniciar','${PED}','${TOKEN}')`);
 await assertRejects(()=>resultado(db,`fn_refaturar_nf_sub_registrar('${DEV}','gerando')`),Error,'Descarte');
 await assertRejects(()=>resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','concluir','${PED}','${NOVA}',123)`),Error,'Rascunho mudou');
 await resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','falha','${PED}','${TOKEN}',123)`);
 assertEquals((await db.query('SELECT nf_sub_status,nf_sub_bling_id,nf_sub_numero FROM devolucao')).rows,[{nf_sub_status:'rascunho',nf_sub_bling_id:123,nf_sub_numero:'001206'}]);
 await resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','iniciar','${PED}','${TOKEN}')`);
 await resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','concluir','${PED}','${TOKEN}',123)`);
 assertEquals((await db.query('SELECT nf_sub_status,nf_sub_bling_id,nf_sub_numero,nf_sub_descarte_token FROM devolucao')).rows,[{nf_sub_status:null,nf_sub_bling_id:null,nf_sub_numero:null,nf_sub_descarte_token:null}]);
 assertEquals((await db.query('SELECT count(*)::int n FROM pedido_eventos')).rows,[{n:1}]);
 await resultado(db,`fn_devolucao_reenvio_escolher_cd('${DEV}','SITE-SP')`);
}));
Deno.test('NF autorizada recusa descarte',()=>caso(async db=>{
 await db.exec("UPDATE devolucao SET nf_sub_status='autorizada'");
 await assertRejects(()=>resultado(db,`fn_devolucao_reenvio_descartar_registrar('${DEV}','iniciar','${PED}','${TOKEN}')`),Error,'NF autorizada');
}));
