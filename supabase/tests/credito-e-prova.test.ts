import {PGlite} from 'npm:@electric-sql/pglite@0.6.1';
import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler=(p:string)=>Deno.readTextFile(new URL(p,import.meta.url));
const id=(n:number)=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const PED=id(1),HAV=id(2),PAR=id(3);
async function preparar(){
 const db=new PGlite();await db.exec(await ler('./fixtures/credito-cobre-portao.sql'));
 await db.exec('BEGIN;'+await ler('../../drizzle/migrations/0180_credito_cobre_mata_portao.sql')+'COMMIT;');
 await db.exec(await ler('./fixtures/credito-e-prova.sql'));
 await db.exec(`BEGIN; INSERT INTO pedidos VALUES('${PED}','${PAR}','VD-TESTE',334.96,'aguardando_pagamento');`);
 return db;
}
const estagio=async(db:PGlite)=>(await db.query<any>('SELECT estagio FROM pedidos')).rows[0].estagio;
const avancar=(db:PGlite)=>db.query(`SELECT transicionar_pedido('${PED}','descendo_bling')`);
Deno.test('(a) crédito aplicado = total avança; ROLLBACK',async()=>{const db=await preparar();try{
 await db.exec(`INSERT INTO haver_aplicacao(haver_id,pedido_id,valor_aplicado) VALUES('${HAV}','${PED}',334.96)`);
 await avancar(db);assertEquals(await estagio(db),'descendo_bling');await db.exec('ROLLBACK');}finally{await db.close();}});
Deno.test('(b) crédito parcial sem outra prova continua barrado; ROLLBACK',async()=>{const db=await preparar();try{
 await db.exec(`INSERT INTO haver_aplicacao(haver_id,pedido_id,valor_aplicado) VALUES('${HAV}','${PED}',334.94)`);
 await assertRejects(()=>avancar(db),Error,'sem prova de pagamento');await db.exec('ROLLBACK');}finally{await db.close();}});
Deno.test('(c) sem crédito nem prova continua barrado; ROLLBACK',async()=>{const db=await preparar();try{
 await assertRejects(()=>avancar(db),Error,'sem prova de pagamento');await db.exec('ROLLBACK');}finally{await db.close();}});
Deno.test('(d) situação VD-0177: portão provisório + crédito = total → desce e portão cancelado; ROLLBACK',async()=>{const db=await preparar();try{
 await db.exec(`INSERT INTO haver_cliente VALUES('${HAV}','${PAR}','disponivel',334.96,'ajuste',NULL,NULL);
  INSERT INTO pedido_portao(pedido_id,status) VALUES('${PED}','provisorio');
  INSERT INTO provisao_recebimento(pedido_id,valor,eh_portao,status) VALUES('${PED}',334.96,true,'prevista');
  INSERT INTO pagamento_link(pedido_id,status) VALUES('${PED}','aberto');`);
 const r=(await db.query<any>('SELECT aplicar_haver_pedido($1,$2) r',[HAV,PED])).rows[0].r;
 assertEquals(r.caso,'haver_cobre_pedido');assertEquals(r.portoes_cancelados,1);
 assertEquals(await estagio(db),'descendo_bling');
 assertEquals((await db.query<any>('SELECT status FROM pedido_portao')).rows,[{status:'cancelado'}]);
 await db.exec('ROLLBACK');assertEquals((await db.query<any>('SELECT count(*)::int n FROM pedidos')).rows[0].n,0);}finally{await db.close();}});
