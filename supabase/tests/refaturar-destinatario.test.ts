// Actual production SQL + migration, isolated PostgreSQL; never creates real NFs.
import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
const DEV='00000000-0000-0000-0000-000000000001';
const NF='00000000-0000-0000-0000-000000000002';
const PED='00000000-0000-0000-0000-000000000003';
const CLI='00000000-0000-0000-0000-000000000004';
const NAT='00000000-0000-0000-0000-000000000005';
const OUTRO='00000000-0000-0000-0000-000000000006';
type Payload={destinatario:{nome:string;numeroDocumento:string;tipoPessoa:string;endereco:{endereco:string;numero:string;bairro:string;municipio:string;uf:string;cep:string}};itens:unknown[];valor_frete:number;valor:number};
async function preparar() {
  const db=new PGlite();
  await db.exec(await ler('./fixtures/refaturar-destinatario.sql'));
  await db.exec('BEGIN;'+await ler('../../drizzle/migrations/0148_refaturar_destinatario_escalar_pedido.sql')+'COMMIT;');
  await db.exec(`
    INSERT INTO parceiros_comerciais VALUES('${CLI}','Simone Silva','876.800.684-53',NULL,'PF');
    INSERT INTO pedidos VALUES('${PED}','SHP-1423','B2C',NULL,'${CLI}');
    INSERT INTO naturezas_operacao VALUES('${NAT}','venda','Venda');
    INSERT INTO centro_distribuicao VALUES('${OUTRO}','CD-TESTE','12345678000199',1);
    INSERT INTO naturezas_operacao_cd VALUES('${NAT}',123,'B2C','CD-TESTE');
    INSERT INTO nfs_emitidas(id,numero,situacao,emitente_cnpj,raw,itens_json,valor_frete,valor_nota)
      VALUES('${NF}','ORIGINAL','cancelada','12345678000199','{"loja":{"id":1},"contato":{"nome":"Contato NF original","numeroDocumento":"11122233344"}}',
        '[{"codigo":"SKU-1","descricao":"Item 1","quantidade":1,"valor":26.91,"ncm":"12345678","origem":0},
          {"codigo":"SKU-2","descricao":"Item 2","quantidade":1,"valor":26.91,"ncm":"12345678","origem":0},
          {"codigo":"SKU-3","descricao":"Item 3","quantidade":1,"valor":26.91,"ncm":"12345678","origem":0},
          {"codigo":"SKU-4","descricao":"Item 4","quantidade":1,"valor":26.91,"ncm":"12345678","origem":0},
          {"codigo":"SKU-5","descricao":"Item 5","quantidade":1,"valor":26.91,"ncm":"12345678","origem":0}]',32.85,167.40);
    INSERT INTO devolucao(id,numero,finalidade,desfecho,canal,status,pedido_id,nf_original_id,nf_sub_status,nf_dev_status,endereco_reenvio)
      VALUES('${DEV}','DEV-TESTE','devolucao','reenvio','b2c','aguardando_retorno','${PED}','${NF}','erro','autorizada',
        '{"logradouro":"Rua Coemaçu","numero":"1009","bairro":"Quintas","cidade":"Natal","uf":"RN","cep":"59035060"}');
    INSERT INTO vw_devolucao VALUES('${DEV}',5,5);
  `);
  return db;
}
async function payload(db:PGlite) {
  return (await db.query<{payload:Payload}>(`SELECT fn_refaturar_dados_nf_substituta('${DEV}') payload`)).rows[0].payload;
}
Deno.test('devolução sem parceiro usa parceiro do pedido e preserva endereço/5 itens/frete/total',async()=>{
  const db=await preparar();
  try {
    const p=await payload(db);
    assertEquals(p.destinatario,{nome:'Simone Silva',numeroDocumento:'87680068453',tipoPessoa:'F',endereco:{endereco:'Rua Coemaçu',numero:'1009',bairro:'Quintas',municipio:'Natal',uf:'RN',cep:'59035060'}});
    assertEquals(p.itens.length,5);
    assertEquals(p.valor_frete,32.85);
    assertEquals(p.valor,167.40);
  } finally {await db.close();}
});
Deno.test('parceiro da devolução tem precedência sobre parceiro do pedido',async()=>{
  const db=await preparar();
  try {
    await db.exec(`INSERT INTO parceiros_comerciais VALUES('${OUTRO}','Empresa teste',NULL,'12.345.678/0001-99','PJ'); UPDATE devolucao SET parceiro_id='${OUTRO}';`);
    const p=await payload(db);
    assertEquals(p.destinatario.nome,'Empresa teste');
    assertEquals(p.destinatario.numeroDocumento,'12345678000199');
    assertEquals(p.destinatario.tipoPessoa,'J');
  } finally {await db.close();}
});
for(const caso of ['sem parceiro','sem documento']) {
  Deno.test(`fallback do contato da NF original: ${caso}`,async()=>{
    const db=await preparar();
    try {
      await db.exec(caso==='sem parceiro'?'UPDATE pedidos SET parceiro_id=NULL':'UPDATE parceiros_comerciais SET cpf=NULL,cnpj=NULL');
      const p=await payload(db);
      assertEquals(p.destinatario.nome,'Contato NF original');
      assertEquals(p.destinatario.numeroDocumento,'11122233344');
    } finally {await db.close();}
  });
}
Deno.test('sem documento no parceiro e NF original mantém recusa sem CPF/CNPJ',async()=>{
  const db=await preparar();
  try {
    await db.exec(`UPDATE parceiros_comerciais SET cpf=NULL; UPDATE nfs_emitidas SET raw=raw||'{"contato":{}}'::jsonb;`);
    await assertRejects(()=>payload(db),Error,'sem CPF/CNPJ do destinatário');
  } finally {await db.close();}
});
Deno.test('registrar permite nova tentativa erro → gerando sem criar NF',async()=>{
  const db=await preparar();
  try {
    const r=await db.query<{resultado:{ok:boolean;nf_sub_status:string}}>(`SELECT fn_refaturar_nf_sub_registrar('${DEV}','gerando') resultado`);
    assertEquals(r.rows[0].resultado.ok,true);
    assertEquals(r.rows[0].resultado.nf_sub_status,'gerando');
    assertEquals((await db.query('SELECT nf_sub_status,nf_substituta_id FROM devolucao')).rows,[{nf_sub_status:'gerando',nf_substituta_id:null}]);
    assertEquals((await db.query('SELECT count(*)::int n FROM nfs_emitidas')).rows,[{n:1}]);
  } finally {await db.close();}
});
Deno.test('registrar continua recusando rascunho vivo',async()=>{
  const db=await preparar();
  try {
    await db.exec("UPDATE devolucao SET nf_sub_status='rascunho'");
    await assertRejects(()=>db.query(`SELECT fn_refaturar_nf_sub_registrar('${DEV}','gerando')`),Error,'não gerar de novo');
  } finally {await db.close();}
});