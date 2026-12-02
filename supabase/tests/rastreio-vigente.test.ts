import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
const PED='00000000-0000-0000-0000-000000000001';
const NORMAL='00000000-0000-0000-0000-000000000002';
const ler=(nome:string)=>Deno.readTextFile(new URL(`./fixtures/rastreio-vigente/${nome}`,import.meta.url));
async function preparar() {
  const db=new PGlite();
  await db.exec(await ler('base.sql'));
  for (const nome of ['fn_trg_rastreio_pedido_entregue','fn_trg_rastreio_pedido_em_transito','fn_trg_shopify_fulfillment_entrega','fn_b2c_abrir_devolucao_por_rastreio','fn_rastreio_conciliar_entregue','fn_mesa_sp_despachar_por_rastreio','fn_mesa_sp_despachar']) await db.exec(await ler(`${nome}.sql`));
  const migration=await Deno.readTextFile(Deno.env.get('RASTREIO_MIGRATION') ?? new URL('../../drizzle/migrations/0153_rastreio_vigente_global.sql',import.meta.url));
  // Execute the actual migration blocks; unrelated consumers need their own full schemas.
  const core=migration.split('-- consumer: leitores_operacionais')[0];
  const bloco=(nome:string)=>migration.split(`-- consumer: ${nome}\n`)[1]?.split('-- consumer:')[0] ?? '';
  await db.exec(`BEGIN;${core}${bloco('gatilhos_operacionais')}${bloco('shopify_adapter')}COMMIT;`);
  // Apply the same actual reader rewrite for the two operational routines exercised here.
  const readers=bloco('leitores_operacionais');
  const regra=readers.match(/definicao := regexp_replace\(definicao, .*?;/)?.[0];
  if (!regra) throw new Error('Regra da migração ausente');
  await db.exec(`DO $$ DECLARE definicao text; nome text; BEGIN FOREACH nome IN ARRAY ARRAY['fn_b2c_abrir_devolucao_por_rastreio(boolean)','fn_rastreio_conciliar_entregue(boolean)','fn_mesa_sp_despachar_por_rastreio(text)'] LOOP definicao := pg_get_functiondef(('public.'||nome)::regprocedure); ${regra} EXECUTE definicao; END LOOP; END $$;`);
  const portas=await Deno.readTextFile(new URL('../../drizzle/migrations/0154_rastreio_vigente_portas_operacionais.sql',import.meta.url));
  await db.exec(`BEGIN;${portas}COMMIT;`);
  await db.exec(`CREATE TRIGGER entrega AFTER INSERT OR UPDATE ON pedido_rastreamento FOR EACH ROW EXECUTE FUNCTION fn_trg_rastreio_pedido_entregue();
    CREATE TRIGGER transito AFTER INSERT OR UPDATE ON pedido_rastreamento FOR EACH ROW EXECUTE FUNCTION fn_trg_rastreio_pedido_em_transito();
    CREATE TRIGGER shopify AFTER INSERT OR UPDATE ON shopify_fulfillments FOR EACH ROW EXECUTE FUNCTION fn_trg_shopify_fulfillment_entrega();
    INSERT INTO pedidos(id,id_externo,estagio) VALUES('${PED}','SHP-SINTETICO','faturado'),('${NORMAL}','NORMAL','faturado');
    INSERT INTO shopify_pedidos(shopify_id,wns_pedido_id,tracking_number,order_name) VALUES('LOJA-SINTETICA','${PED}','AP595844710BR','#SINTETICO');
    INSERT INTO devolucao(pedido_id,shopify_pedido_id,desfecho,reenvio_em) VALUES('${PED}','LOJA-SINTETICA','reenvio','2026-12-01T20:00:00Z');
    INSERT INTO pedido_rastreamento(pedido_id,codigo_rastreio,criado_em) VALUES('${PED}','AP595844710BR','2026-10-09T10:00:00Z');`);
  return db;
}
async function caso(fn:(db:PGlite)=>Promise<void>){const db=await preparar();try{await fn(db);}finally{await db.close();}}
async function linhas(db:PGlite,sql:string){return (await db.query(sql)).rows;}
const novo=`INSERT INTO pedido_rastreamento(pedido_id,codigo_rastreio,criado_em) VALUES('${PED}','AB123456789BR','2026-12-02T10:00:00Z')`;
Deno.test('reenvio: só código novo é vigente; antigo continua no histórico',()=>caso(async db=>{
 await db.exec(novo);
 assertEquals(await linhas(db,`SELECT codigo_rastreio FROM vw_pedido_rastreio_vigente WHERE pedido_id='${PED}'`),[{codigo_rastreio:'AB123456789BR'}]);
 assertEquals(await linhas(db,`SELECT count(*)::int n FROM pedido_rastreamento WHERE pedido_id='${PED}'`),[{n:2}]);
}));
Deno.test('sem código novo não reaproveita antigo; igualdade e data nula não são posteriores',()=>caso(async db=>{
 await db.exec(`INSERT INTO pedido_rastreamento(pedido_id,codigo_rastreio,criado_em) VALUES('${PED}','IGUAL','2026-12-01T20:00:00Z'),('${PED}','SEM-DATA',NULL)`);
 assertEquals(await linhas(db,`SELECT count(*)::int n FROM vw_pedido_rastreio_vigente WHERE pedido_id='${PED}'`),[{n:0}]);
 assertEquals(await linhas(db,'SELECT tracking_number FROM vw_shopify_pedidos_rastreio'),[{tracking_number:null}]);
}));
Deno.test('sem reenvio preserva todas as linhas; split e múltiplos volumes não colapsam',()=>caso(async db=>{
 await db.exec(`INSERT INTO pedido_rastreamento(pedido_id,codigo_rastreio,criado_em) VALUES('${NORMAL}','NORMAL-1','2026-10-01'),('${NORMAL}','NORMAL-2',NULL)`);
 assertEquals(await linhas(db,`SELECT count(*)::int n FROM vw_pedido_rastreio_vigente WHERE pedido_id='${NORMAL}'`),[{n:2}]);
}));
Deno.test('ponte Shopify aplica corte sem devolucao.pedido_id e sem pedido_id no rastreio antigo',()=>caso(async db=>{
 await db.exec(`UPDATE devolucao SET pedido_id=NULL; UPDATE pedido_rastreamento SET pedido_id=NULL WHERE codigo_rastreio='AP595844710BR';${novo}`);
 assertEquals(await linhas(db,'SELECT codigo_rastreio FROM vw_pedido_rastreio_vigente'),[{codigo_rastreio:'AB123456789BR'}]);
}));
Deno.test('reenvios repetidos usam a última data; qualquer status e reenvio_status não interferem',()=>caso(async db=>{
 await db.exec(`${novo};INSERT INTO devolucao(pedido_id,desfecho,reenvio_em) VALUES('${PED}','reenvio','2026-12-03')`);
 assertEquals(await linhas(db,'SELECT count(*)::int n FROM vw_pedido_rastreio_vigente'),[{n:0}]);
}));
Deno.test('evento de entrega do antigo não altera estágio, entrega nem eventos; novo altera',()=>caso(async db=>{
 await db.exec(`UPDATE pedido_rastreamento SET entregue=true,status_atual='Objeto entregue ao remetente' WHERE codigo_rastreio='AP595844710BR'`);
 assertEquals(await linhas(db,`SELECT estagio,entregue_em FROM pedidos WHERE id='${PED}'`),[{estagio:'faturado',entregue_em:null}]);
 assertEquals(await linhas(db,'SELECT count(*)::int n FROM pedido_eventos'),[{n:0}]);
 await db.exec(`${novo}; UPDATE pedido_rastreamento SET entregue=true WHERE codigo_rastreio='AB123456789BR'`);
 assertEquals(await linhas(db,`SELECT estagio FROM pedidos WHERE id='${PED}'`),[{estagio:'entregue'}]);
}));
Deno.test('evento de trânsito do antigo não movimenta pedido; novo mantém automação',()=>caso(async db=>{
 await db.exec(`UPDATE pedido_rastreamento SET estado_canonico='em_transito' WHERE codigo_rastreio='AP595844710BR'`);
 assertEquals(await linhas(db,`SELECT estagio FROM pedidos WHERE id='${PED}'`),[{estagio:'faturado'}]);
 assertEquals(await linhas(db,'SELECT count(*)::int n FROM pedido_eventos'),[{n:0}]);
 await db.exec(`${novo}; UPDATE pedido_rastreamento SET estado_canonico='em_transito' WHERE codigo_rastreio='AB123456789BR'`);
 assertEquals(await linhas(db,`SELECT estagio FROM pedidos WHERE id='${PED}'`),[{estagio:'em_transporte'}]);
}));
Deno.test('webhook Shopify antigo não confirma entrega; novo segue sendo testemunha',()=>caso(async db=>{
 await db.exec(`INSERT INTO shopify_fulfillments VALUES('AP595844710BR','delivered',now())`);
 assertEquals(await linhas(db,"SELECT entregue_fonte FROM pedido_rastreamento WHERE codigo_rastreio='AP595844710BR'"),[{entregue_fonte:null}]);
 await db.exec(`${novo};INSERT INTO shopify_fulfillments VALUES('AB123456789BR','delivered',now())`);
 assertEquals(await linhas(db,"SELECT entregue_fonte FROM pedido_rastreamento WHERE codigo_rastreio='AB123456789BR'"),[{entregue_fonte:'shopify'}]);
}));
Deno.test('retorno BDE/23 antigo não abre devolução nem entra nos candidatos; novo entra',()=>caso(async db=>{
 const eventos=JSON.stringify([{codigo:'BDE',tipo:'23',dtHrCriado:'2026-12-02T10:00:00',unidade:{endereco:{cidade:'CD'}}},{codigo:'PO',dtHrCriado:'2026-10-10T10:00:00',unidade:{endereco:{cidade:'CD'}}}]);
 await db.exec(`UPDATE devolucao SET status='cancelada'; UPDATE pedido_rastreamento SET estado_canonico='devolucao',eventos='${eventos}',status_atual='Objeto entregue ao remetente' WHERE codigo_rastreio='AP595844710BR'`);
 assertEquals((await db.query<{r:{candidatos:number}}>('SELECT fn_b2c_abrir_devolucao_por_rastreio(false) r')).rows[0].r.candidatos,0);
 assertEquals(await linhas(db,'SELECT count(*)::int n FROM registros_devolucao'),[{n:0}]);
 await db.exec(`${novo};UPDATE pedido_rastreamento SET estado_canonico='devolucao',eventos='${eventos}' WHERE codigo_rastreio='AB123456789BR'`);
 assertEquals((await db.query<{r:{candidatos:number}}>('SELECT fn_b2c_abrir_devolucao_por_rastreio(true) r')).rows[0].r.candidatos,1);
}));
Deno.test('conciliador não usa entrega histórica; adapter Shopify oferece novo mesmo com espelho antigo',()=>caso(async db=>{
 await db.exec(`UPDATE pedido_rastreamento SET entregue=true WHERE codigo_rastreio='AP595844710BR';${novo}`);
 assertEquals((await db.query<{r:{aplicados:number}}>('SELECT fn_rastreio_conciliar_entregue(true) r')).rows[0].r.aplicados,0);
 assertEquals(await linhas(db,'SELECT tracking_number FROM vw_shopify_pedidos_rastreio'),[{tracking_number:'AB123456789BR'}]);
}));
Deno.test('Mesa SP recusa código antigo na fonte de despacho',()=>caso(async db=>{
 assertEquals((await db.query<{r:{motivo:string}}>("SELECT fn_mesa_sp_despachar_por_rastreio('AP595844710BR') r")).rows[0].r.motivo,'sem_pedido');
 assertEquals(await linhas(db,'SELECT count(*)::int n FROM pedido_eventos'),[{n:0}]);
}));
Deno.test('gatilho de coleta SP não chama despacho no evento antigo, mas chama no novo',()=>caso(async db=>{
 await db.exec(`CREATE TABLE chamadas_coleta(codigo text);
 CREATE OR REPLACE FUNCTION fn_correios_primeiro_movimento(jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT CASE WHEN jsonb_array_length($1)>0 THEN '{}'::jsonb END $$;
 CREATE OR REPLACE FUNCTION fn_mesa_sp_despachar_por_rastreio(p_codigo text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO chamadas_coleta VALUES($1); RETURN '{}'::jsonb; END $$;
 CREATE TRIGGER mesa AFTER INSERT OR UPDATE ON pedido_rastreamento FOR EACH ROW EXECUTE FUNCTION fn_trg_rastreio_mesa_despachado();
 UPDATE pedido_rastreamento SET eventos='[{"codigo":"PO"}]' WHERE codigo_rastreio='AP595844710BR'`);
 assertEquals(await linhas(db,'SELECT codigo FROM chamadas_coleta'),[]);
 await db.exec(`${novo}; UPDATE pedido_rastreamento SET eventos='[{"codigo":"PO"}]' WHERE codigo_rastreio='AB123456789BR'`);
 assertEquals(await linhas(db,'SELECT codigo FROM chamadas_coleta'),[{codigo:'AB123456789BR'}]);
}));
Deno.test('despacho manual recusa bipe do antigo e aceita o novo pelas mesmas validações',()=>caso(async db=>{
 await db.exec(`UPDATE pedidos SET estagio='em_separacao' WHERE id='${PED}';
 INSERT INTO pedido_eventos(pedido_id,tipo_evento,criado_em) VALUES('${PED}','mesa_embalado','2026-12-02T10:00:00Z'),('${PED}','mesa_documentos_ok','2026-12-02T10:01:00Z');`);
 await assertRejects(()=>db.query(`SELECT fn_mesa_sp_despachar('${PED}','CORREIOS','AP595844710BR')`),Error,'pertence ao envio anterior');
 assertEquals(await linhas(db,`SELECT estagio FROM pedidos WHERE id='${PED}'`),[{estagio:'em_separacao'}]);
 assertEquals(await linhas(db,"SELECT count(*)::int n FROM pedido_eventos WHERE tipo_evento='mesa_despachado'"),[{n:0}]);
 await db.exec(novo);
 await db.query(`SELECT fn_mesa_sp_despachar('${PED}','CORREIOS','AB123456789BR')`);
 assertEquals(await linhas(db,`SELECT estagio FROM pedidos WHERE id='${PED}'`),[{estagio:'em_transporte'}]);
}));
