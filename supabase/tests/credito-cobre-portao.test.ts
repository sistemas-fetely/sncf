import {PGlite} from 'npm:@electric-sql/pglite@0.6.1';
import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler=(p:string)=>Deno.readTextFile(new URL(p,import.meta.url));
const id=(n:number)=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const PED=id(1),HAV=id(2),PAR=id(3),OUTRO=id(4);
const aviso='Credito do cliente cobriu o pedido - link sera cancelado no Safra';
async function preparar(saldo:number) {
 const db=new PGlite();await db.exec(await ler('./fixtures/credito-cobre-portao.sql'));
 await db.exec('BEGIN;'+await ler('../../drizzle/migrations/0180_credito_cobre_mata_portao.sql')+'COMMIT;');
 await db.exec(`BEGIN; INSERT INTO pedidos VALUES('${PED}','${PAR}','VD-TESTE',358.72,'aguardando_pagamento');
 INSERT INTO haver_cliente VALUES('${HAV}','${PAR}','disponivel',${saldo},'ajuste',NULL,NULL);
 INSERT INTO pedido_portao(pedido_id,status) VALUES('${PED}','provisorio');
 INSERT INTO provisao_recebimento(pedido_id,valor,eh_portao,status,pago_em) VALUES('${PED}',358.72,true,'prevista',NULL);
 INSERT INTO pagamento_link(pedido_id,status,erro) VALUES('${PED}','aberto',NULL),('${PED}','criando',NULL);`);
 return db;
}
async function aplicar(db:PGlite) {return (await db.query<any>('SELECT aplicar_haver_pedido($1,$2) r',[HAV,PED])).rows[0].r;}
async function voltar(db:PGlite) {await db.exec('ROLLBACK');assertEquals((await db.query<any>('SELECT count(*)::int n FROM pedidos')).rows[0].n,0);assertEquals((await db.query<any>('SELECT count(*)::int n FROM haver_aplicacao')).rows[0].n,0);}
Deno.test('cobertura total: cancela portão provisório antes de descer, apaga provisão não paga, marca links e retorna contagem; ROLLBACK',async()=>{
 const db=await preparar(358.72);try {
 const r=await aplicar(db);assertEquals(r.caso,'haver_cobre_pedido');assertEquals(r.portoes_cancelados,1);assertEquals(r.diferenca,0);assertEquals(r.provisao_criada,true);
 assertEquals((await db.query<any>('SELECT status FROM pedido_portao')).rows,[{status:'cancelado'}]);
 assertEquals((await db.query<any>('SELECT count(*)::int n FROM provisao_recebimento WHERE eh_portao')).rows[0].n,0);
 assertEquals((await db.query<any>('SELECT tipo_pagamento,eh_portao FROM provisao_recebimento')).rows,[{tipo_pagamento:'haver',eh_portao:false}]);
 assertEquals((await db.query<any>('SELECT status,erro FROM pagamento_link ORDER BY status')).rows,[{status:'aberto',erro:aviso},{status:'criando',erro:aviso}]);
 assertEquals((await db.query<any>('SELECT estagio FROM pedidos')).rows[0].estagio,'descendo_bling');
 assertEquals((await db.query<any>('SELECT metadata FROM pedido_eventos')).rows[0].metadata.portoes_cancelados,1);
 assertEquals(Number((await db.query<any>('SELECT saldo FROM haver_cliente')).rows[0].saldo),0);
 await voltar(db);
 }finally{await db.close();}
});
Deno.test('diferença a cobrar: 334,96 para 358,72 deixa 23,76; portão, provisão e links intactos; ROLLBACK',async()=>{
 const db=await preparar(334.96);try {
 const antes=(await db.query<any>(`SELECT (SELECT jsonb_agg(p) FROM pedido_portao p) portao,(SELECT jsonb_agg(p) FROM provisao_recebimento p) provisao,(SELECT jsonb_agg(p ORDER BY status) FROM pagamento_link p) links`)).rows[0];
 const r=await aplicar(db);assertEquals(r.caso,'diferenca_a_cobrar');assertEquals(r.diferenca,23.76);assertEquals(r.portoes_cancelados,0);assertEquals(r.provisao_criada,false);
 const depois=(await db.query<any>(`SELECT (SELECT jsonb_agg(p) FROM pedido_portao p) portao,(SELECT jsonb_agg(p) FROM provisao_recebimento p) provisao,(SELECT jsonb_agg(p ORDER BY status) FROM pagamento_link p) links`)).rows[0];assertEquals(depois,antes);
 assertEquals((await db.query<any>('SELECT estagio FROM pedidos')).rows[0].estagio,'aguardando_pagamento');
 assertEquals((await db.query<any>('SELECT metadata FROM pedido_eventos')).rows[0].metadata.portoes_cancelados,0);await voltar(db);
 }finally{await db.close();}
});
Deno.test('cobertura total preserva provisões pagas/não portão, portão confirmado e link pago/outro pedido; ROLLBACK',async()=>{
 const db=await preparar(400);try {
 await db.exec(`INSERT INTO provisao_recebimento(pedido_id,valor,eh_portao,status,pago_em) VALUES('${PED}',10,true,'prevista',now()),('${PED}',20,false,'prevista',NULL),('${PED}',30,true,'paga',now()),('${OUTRO}',40,true,'prevista',NULL);INSERT INTO pedido_portao(pedido_id,status) VALUES('${PED}','confirmado'),('${OUTRO}','provisorio');INSERT INTO pagamento_link(pedido_id,status,erro) VALUES('${PED}','pago','preservar'),('${OUTRO}','aberto','outro');`);
 const r=await aplicar(db);assertEquals(r.portoes_cancelados,1);assertEquals(r.saldo_haver,41.28);assertEquals(r.provisao_criada,false);
 assertEquals((await db.query<any>('SELECT count(*)::int n FROM provisao_recebimento')).rows[0].n,4);
 assertEquals((await db.query<any>(`SELECT status FROM pedido_portao WHERE pedido_id='${OUTRO}'`)).rows[0].status,'provisorio');
 assertEquals((await db.query<any>("SELECT erro FROM pagamento_link WHERE status='pago'")).rows[0].erro,'preservar');
 assertEquals((await db.query<any>(`SELECT erro FROM pagamento_link WHERE pedido_id='${OUTRO}'`)).rows[0].erro,'outro');await voltar(db);
 }finally{await db.close();}
});
Deno.test('sem permissão recusa antes de consumir crédito ou cancelar portão; ROLLBACK',async()=>{
 const db=await preparar(358.72);try{await db.exec("SET test.permitido='nao'");await assertRejects(()=>aplicar(db),'','Sem permissao');await db.exec('ROLLBACK');}finally{await db.close();}
});
Deno.test('haver de adiantamento com origem viva continua bloqueado; ROLLBACK',async()=>{
 const db=await preparar(358.72);try{await db.exec(`INSERT INTO pedidos VALUES('${OUTRO}','${PAR}','ORIGEM',100,'aguardando_pagamento');UPDATE haver_cliente SET origem='adiantamento',origem_pedido_id='${OUTRO}' WHERE id='${HAV}'`);await assertRejects(()=>aplicar(db),'','Este valor nao e credito');await db.exec('ROLLBACK');}finally{await db.close();}
});
Deno.test('restante considera aplicações anteriores antes de cancelar portão; ROLLBACK',async()=>{
 const db=await preparar(334.96);try{await db.exec(`INSERT INTO haver_aplicacao(haver_id,pedido_id,valor_aplicado) VALUES('${OUTRO}','${PED}',23.76)`);const r=await aplicar(db);assertEquals(r.caso,'haver_cobre_pedido');assertEquals(r.valor_aplicado,334.96);assertEquals(r.portoes_cancelados,1);await voltar(db);}finally{await db.close();}
});
