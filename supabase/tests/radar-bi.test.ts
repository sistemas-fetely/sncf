import {PGlite} from 'npm:@electric-sql/pglite@0.6.1';
import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler=(p:string)=>Deno.readTextFile(new URL(p,import.meta.url));
async function preparar() {
 const db=new PGlite();await db.exec(await ler('./fixtures/radar-bi.sql'));
 for(const p of ['0174_bi_radar_camada','0175_bi_radar_calculo_insights','0176_bi_radar_segmentos_agregados','0177_bi_radar_report_reserva','0179_bi_radar_insight_fim_mes'])await db.exec('BEGIN;'+await ler('../../drizzle/migrations/'+p+'.sql')+'COMMIT;');
 return db;
}
Deno.test('Radar — pagamento em São Paulo, cancelados excluídos, current_quantity e totais exatos',async()=>{
 const db=await preparar();try {
 await db.exec(`INSERT INTO shopify_pedidos VALUES('1','#1','2026-06-02 01:00Z',NULL,100,10,20,5,110,'pix','SP'),('2','#2','2026-06-02 03:01Z',NULL,1000,0,0,0,1000,'cartao','RJ'),('3','#3','2026-06-01 15:00Z','2026-06-01 16:00Z',999,0,0,0,999,'pix','SP'); INSERT INTO shopify_itens VALUES('1','P','Produto',8,3,10),('2','P','Produto',20,20,10);INSERT INTO vw_pedido_rentabilidade VALUES('SHP-1','B2C',20,50);`);
 await db.query("SELECT fn_bi_venda_dia_calcular('b2c','2026-06-01')");
 const r=(await db.query<any>("SELECT * FROM bi_venda_dia WHERE dia='2026-06-01'")).rows[0];
 assertEquals(r.pedidos,1);assertEquals(r.pedidos_cancelados,1);assertEquals(Number(r.receita_bruta),100);assertEquals(Number(r.descontos),10);assertEquals(Number(r.frete_cobrado),20);assertEquals(Number(r.reembolsos),5);assertEquals(Number(r.receita_liquida),105);assertEquals(r.itens,3);assertEquals(Number(r.ticket_medio),105);assertEquals(Number(r.itens_por_pedido),3);assertEquals(Number(r.cmv),20);assertEquals(Number(r.margem_contribuicao),50);
 assertEquals((await db.query<any>("SELECT pedidos,itens,receita FROM bi_venda_segmento_dia WHERE tipo='produto'")).rows.map(r=>({...r,receita:Number(r.receita)})),[{pedidos:1,itens:3,receita:30}]);
 await db.query("SELECT fn_bi_venda_dia_calcular('b2c','2026-06-01')");assertEquals((await db.query<any>('SELECT count(*)::int n FROM bi_venda_dia')).rows[0].n,1);
 }finally{await db.close();}
});
Deno.test('Radar — clientes novos/recorrentes pela primeira compra e checkout por criação',async()=>{
 const db=await preparar();try {
 await db.exec(`INSERT INTO shopify_pedidos VALUES('1','#1','2026-06-01 12:00Z',NULL,100,0,0,0,100,'pix','SP'),('2','#2','2026-06-02 12:00Z',NULL,200,0,0,0,200,'pix','SP'),('3','#3','2026-06-02 14:00Z',NULL,100,0,0,0,100,'pix','SP');INSERT INTO shopify_pedido_cliente VALUES('1','A'),('2','A'),('3','B');INSERT INTO shopify_checkouts VALUES('2026-06-02 01:00Z',NULL,50),('2026-06-02 12:00Z',NULL,200),('2026-06-02 13:00Z','2026-06-02 14:00Z',100);`);
 await db.query("SELECT fn_bi_venda_dia_calcular('b2c','2026-06-02')");const r=(await db.query<any>('SELECT * FROM bi_venda_dia')).rows[0];assertEquals(r.clientes_novos,1);assertEquals(r.clientes_recorrentes,1);assertEquals(r.checkouts,2);assertEquals(r.checkouts_abandonados,1);assertEquals(Number(r.valor_abandonado),200);assertEquals(r.margem_pct,null);
 }finally{await db.close();}
});
Deno.test('Radar — sem vendas grava dia vazio e recálculo é inclusivo e idempotente',async()=>{
 const db=await preparar();try{await db.query("SELECT fn_bi_venda_dia_recalcular('b2c','2026-06-01','2026-06-03')");await db.query("SELECT fn_bi_venda_dia_recalcular('b2c','2026-06-01','2026-06-03')");const r=(await db.query<any>('SELECT count(*)::int n,sum(pedidos)::int pedidos FROM bi_venda_dia')).rows[0];assertEquals(r,{n:3,pedidos:0});await assertRejects(()=>db.query("SELECT fn_bi_venda_dia_calcular('b2b','2026-06-01')"));}finally{await db.close();}
});
const limites=[
 ['receita_baixa',59,100,true],['receita_baixa',60,100,false],
 ['abandono_alto',0.31,0.20,true],['abandono_alto',0.30,0.20,false],
 ['reembolsos_altos',201,100,true],['reembolsos_altos',200,100,false],
 ['ticket_caindo',84,100,true],['ticket_caindo',85,100,false],
 ['margem_caindo',0.249,0.30,true],['margem_caindo',0.25,0.30,false],
 ['projecao_baixa',99,100,true],['projecao_baixa',100,100,false],
 ['receita_destaque',151,100,true],['receita_destaque',150,100,false],
] as const;
Deno.test('Radar — as sete regras comparativas respeitam percentuais e pontos percentuais exatos',async()=>{
 const db=await preparar();try{for(const [codigo,v,c,esperado]of limites){const r=(await db.query<any>("SELECT fn_bi_regra_dispara(r,$2,$3,'2026-06-01','2026-06-01 17:00Z') ok FROM bi_regra_alerta r WHERE codigo=$1",[codigo,v,c])).rows[0];assertEquals(r.ok,esperado,codigo+' '+v);}}finally{await db.close();}
});
Deno.test('Radar — zero pedidos só alerta hoje a partir das 14h de São Paulo',async()=>{
 const db=await preparar();try{for(const [agora,dia,pedidos,esperado]of [['2026-06-01 16:59Z','2026-06-01',0,false],['2026-06-01 17:00Z','2026-06-01',0,true],['2026-06-02 17:00Z','2026-06-01',0,false],['2026-06-01 17:00Z','2026-06-01',1,false]]as const){assertEquals((await db.query<any>("SELECT fn_bi_regra_dispara(r,$1,NULL,$2,$3) ok FROM bi_regra_alerta r WHERE codigo='pedidos_zero_14h'",[pedidos,dia,agora])).rows[0].ok,esperado);}}finally{await db.close();}
});
Deno.test('Radar — insight sempre contém resumo, compara semana anterior e regera sem duplicar',async()=>{
 const db=await preparar();try{await db.exec(`INSERT INTO bi_venda_dia(canal,dia,pedidos,receita_liquida,ticket_medio) SELECT 'b2c',d::date,2,100,50 FROM generate_series('2026-05-04'::date,'2026-06-01'::date,'1 day')d;UPDATE bi_venda_dia SET receita_liquida=40 WHERE dia='2026-06-01';`);await db.query("SELECT fn_bi_insight_gerar('b2c','2026-06-01')");const rows=(await db.query<any>("SELECT tipo,valor_comparacao,texto FROM bi_insight WHERE tipo='mudanca'")).rows;assertEquals(rows.length,1);assertEquals(Number(rows[0].valor_comparacao),100);assertEquals(rows[0].texto.includes('2 pedidos'),true);await db.query("SELECT fn_bi_insight_gerar('b2c','2026-06-01')");assertEquals((await db.query<any>("SELECT count(*)::int n FROM bi_insight WHERE tipo='mudanca'")).rows[0].n,1);assertEquals((await db.query<any>("SELECT count(*)::int n FROM bi_insight i JOIN bi_regra_alerta r ON i.regra_id=r.id WHERE r.codigo='receita_baixa'")).rows[0].n,1);}finally{await db.close();}
});
Deno.test('Radar — leitura só Controladoria/admin, escrita/calcular só serviço',async()=>{
 const db=await preparar();try{await db.exec(`SET test.uid='00000000-0000-0000-0000-000000000001';SET test.allowed='no'; SET ROLE authenticated;`);assertEquals((await db.query<any>('SELECT count(*)::int n FROM bi_canal_dim')).rows[0].n,0);await assertRejects(()=>db.query("SELECT fn_bi_venda_dia_calcular('b2c','2026-06-01')"));await assertRejects(()=>db.query("INSERT INTO bi_venda_dia(canal,dia) VALUES('b2c','2026-06-01')"));await db.exec("SET test.allowed='yes';");assertEquals((await db.query<any>('SELECT count(*)::int n FROM bi_canal_dim')).rows[0].n,4);}finally{await db.close();}
});
Deno.test('Radar — reserva evita envio simultâneo, libera após prazo e nunca reenvia dia concluído',async()=>{
 const db=await preparar();try{const dest=(await db.query<any>("SELECT id FROM bi_report_destinatario WHERE email='flavio@fetely.com.br'")).rows[0].id;const reservar=async()=>(await db.query<any>("SELECT fn_bi_report_reservar($1,'b2c','2026-06-01') ok",[dest])).rows[0].ok;assertEquals(await reservar(),true);assertEquals(await reservar(),false);await db.exec("UPDATE bi_report_reserva SET ate=now()-interval '1 minute'");assertEquals(await reservar(),true);await db.query("INSERT INTO bi_report_envio(destinatario_id,canal,dia,enviado_em) VALUES($1,'b2c','2026-06-01',now())",[dest]);await db.exec('DELETE FROM bi_report_reserva');assertEquals(await reservar(),false);}finally{await db.close();}
});
