import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
async function banco() {
 const db = new PGlite();
 await db.exec(await ler('./fixtures/catalogo-ncm-nf.sql'));
 await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0200_catalogo_ncm_nf_confirmacao.sql') + 'COMMIT;');
 await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0201_catalogo_ncm_nf_privilegios.sql') + 'COMMIT;');
 return db;
}
const confirmar = (db: PGlite, sku='TESTE', nf='56600') => db.query<{r:{ok:boolean;id:string}}>('SELECT fn_ncm_nf_confirmar_planilha($1,$2) r',[sku,nf]);
const alertas = async (db: PGlite) => (await db.query("SELECT * FROM vw_conciliacao_fila_todas WHERE regra='sncf_ncm_diverge_nf'")).rows;
Deno.test('confirma os NCMs atuais com autor/data, filtra só o par e sinaliza refresh; idempotente',async()=>{
 const db=await banco(); try {
 assertEquals((await alertas(db)).length,1);
 const a=(await confirmar(db)).rows[0].r; const b=(await confirmar(db)).rows[0].r;
 assertEquals(a.ok,true); assertEquals(b.id,a.id);
 assertEquals((await db.query('SELECT sku,cod_cadastro,nf_numero,ncm_nf,ncm_cadastro,confirmado_por,confirmado_em IS NOT NULL data FROM ncm_nf_confirmacao')).rows,[{sku:'TESTE',cod_cadastro:'01878',nf_numero:'56600',ncm_nf:'3923.30.90',ncm_cadastro:'3924.10.00',confirmado_por:'10000000-0000-0000-0000-000000000001',data:true}]);
 assertEquals(await alertas(db),[]);
 assertEquals((await db.query<{last_value:number}>('SELECT last_value FROM conciliacao_fila_evento_seq')).rows[0].last_value,2);
 assertEquals((await db.query("SELECT regra FROM vw_conciliacao_fila_todas")).rows,[{regra:'outra_regra'}]);
 await db.exec('REFRESH MATERIALIZED VIEW mv_conciliacao_fila');
 assertEquals((await db.query('SELECT regra FROM mv_conciliacao_fila')).rows,[{regra:'outra_regra'}]);
 assertEquals((await db.query("SELECT indexname FROM pg_indexes WHERE tablename='mv_conciliacao_fila'")).rows,[{indexname:'mv_teste_idx'}]);
 } finally {await db.close();}
});
Deno.test('mudança posterior de cadastro, NCM NF ou número da NF reabre alerta sem apagar histórico',async()=>{
 const db=await banco(); try {
 await confirmar(db); await db.exec("UPDATE sncf_produtos SET ncm='3924.90.00' WHERE sku='TESTE'");
 assertEquals((await alertas(db)).length,1); await confirmar(db);
 await db.exec("UPDATE nf_teste SET ncm_nf='3923.90.00' WHERE sku='TESTE'");
 assertEquals((await alertas(db)).length,1); await confirmar(db);
 await db.exec("UPDATE nf_teste SET nf_numero='56601' WHERE sku='TESTE'");
 assertEquals((await alertas(db)).length,1);
 assertEquals((await db.query<{n:number}>('SELECT count(*)::int n FROM ncm_nf_confirmacao')).rows[0].n,3);
 } finally {await db.close();}
});
Deno.test('sem permissão ou sessão recusa; divergência inexistente, resolvida e regra desligada são fail-loud',async()=>{
 const db=await banco(); try {
 await db.exec("SET test.permitido='false'"); await assertRejects(()=>confirmar(db),Error,'Sem permissão');
 await db.exec("SET test.permitido='true';SET test.uid=''"); await assertRejects(()=>confirmar(db),Error,'Sem permissão');
 await db.exec("SET test.uid='10000000-0000-0000-0000-000000000001'");
 await assertRejects(()=>confirmar(db,'INEXISTENTE'),Error,'não existe mais');
 await assertRejects(()=>confirmar(db,'TESTE','00000'),Error,'não existe mais');
 await db.exec("UPDATE sncf_produtos SET ncm='3923.30.90' WHERE sku='TESTE'"); await assertRejects(()=>confirmar(db),Error,'não existe mais');
 await db.exec("UPDATE sncf_produtos SET ncm='3924.10.00' WHERE sku='TESTE'; UPDATE divergencia_regra SET ativo=false"); await assertRejects(()=>confirmar(db),Error,'não existe mais');
 assertEquals((await db.query<{n:number}>('SELECT count(*)::int n FROM ncm_nf_confirmacao')).rows[0].n,0);
 } finally {await db.close();}
});
Deno.test('autenticados só leem: escrita direta recusada e RPC permitida; anônimo não executa',async()=>{
 const db=await banco(); try {
 await db.exec('SET ROLE authenticated');
 assertEquals((await db.query('SELECT * FROM ncm_nf_confirmacao')).rows,[]);
 await assertRejects(()=>db.exec("INSERT INTO ncm_nf_confirmacao(sku,nf_numero,ncm_nf,ncm_cadastro,confirmado_por) VALUES('X','1','A','B','10000000-0000-0000-0000-000000000001')"),Error,'permission denied');
 await assertRejects(()=>db.exec('TRUNCATE ncm_nf_confirmacao'),Error,'permission denied');
 assertEquals((await confirmar(db)).rows[0].r.ok,true);
 await db.exec('RESET ROLE;SET ROLE anon');
 await assertRejects(()=>confirmar(db),Error,'permission denied');
 } finally {await db.close();}
});
