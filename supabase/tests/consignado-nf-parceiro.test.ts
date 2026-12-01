import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { NotaPdf } from '../functions/ler-nf-parceiro-pdf/leitura.ts';
const parceiro='10000000-0000-0000-0000-000000000001';
const nota: ReturnType<typeof NotaPdf.parse>={numero:'026669',serie:'1',data_emissao:'2026-11-30',chave_acesso:null,cnpj_emitente:'12345678000190',natureza_operacao:'Devolução',cfop:'6918',valor_total:19.08,itens:[{codigo:'065119',ean:'0631911280764',descricao:'Jogo americano',quantidade:1,valor_unitario:19.08,valor_total:19.08}]};
async function banco(){const db=new PGlite(); await db.exec(await Deno.readTextFile(new URL('./fixtures/consignado-nf-parceiro.sql',import.meta.url))); await db.exec('BEGIN;'+await Deno.readTextFile(new URL('../../drizzle/migrations/0139_consignado_nf_parceiro_pdf.sql',import.meta.url))+'COMMIT;');return db;}
async function pdf(db:PGlite,n=nota){const r=await db.query<{r:{ok:boolean;id:string;ja_existia:boolean}}>('select fn_consignado_nf_parceiro_pdf_gravar($1,$2) r',[parceiro,n]);return r.rows[0].r;}
async function qive(db:PGlite,itens=nota.itens){const r=await db.query<{r:{ok:boolean;id:string;ja_existia:boolean}}>(`select fn_nfs_stage_inserir_qive('qive','nfe',repeat('1',44),'26669','1','2026-11-30','12345678000190','Parceiro teste',19.08,'Devolução',4,null,$1,'Qive') r`,[itens]);return r.rows[0].r;}
Deno.test('PDF novo e reenvio legítimo retornam mesma NF e preservam fonte/status/zeros/EAN',async()=>{const db=await banco();try{
 const a=await pdf(db),b=await pdf(db);assertEquals(a.ok,true);assertEquals(b.id,a.id);assertEquals(b.ja_existia,true);
 const r=await db.query('select fonte,status,nf_numero,itens from nfs_stage');assertEquals(r.rows,[{fonte:'pdf_parceiro',status:'nao_vinculada',nf_numero:'026669',itens:nota.itens}]);
}finally{await db.close();}});
Deno.test('Qive antes do PDF: mesma NF e apenas EAN ausente enriquecido, sem substituir quantidades/valores',async()=>{const db=await banco();try{
 const a=await qive(db,[{...nota.itens[0],ean:null,quantidade:2,valor_total:38.16}]);const b=await pdf(db);assertEquals(b.id,a.id);
 const r=await db.query<{itens:typeof nota.itens;fonte:string}>('select itens,fonte from nfs_stage');assertEquals(r.rows.length,1);assertEquals(r.rows[0].fonte,'qive');assertEquals(r.rows[0].itens[0].ean,'0631911280764');assertEquals(r.rows[0].itens[0].quantidade,2);assertEquals(r.rows[0].itens[0].valor_total,38.16);
}finally{await db.close();}});
Deno.test('PDF antes da Qive: mesma NF, chave incorporada e EAN já preenchido preservado',async()=>{const db=await banco();try{
 const a=await pdf(db);const b=await qive(db,[{...nota.itens[0],ean:'9999999999999'}]);assertEquals(b.id,a.id);assertEquals(b.ja_existia,true);
 const r=await db.query<{chave:string;itens:typeof nota.itens}>('select nf_chave_acesso chave,itens from nfs_stage');assertEquals(r.rows.length,1);assertEquals(r.rows[0].chave,'1'.repeat(44));assertEquals(r.rows[0].itens[0].ean,'0631911280764');
}finally{await db.close();}});
Deno.test('CNPJ divergente recusa sem criar registro',async()=>{const db=await banco();try{await assertRejects(()=>pdf(db,{...nota,cnpj_emitente:'99999999000199'}));assertEquals((await db.query('select * from nfs_stage')).rows.length,0);}finally{await db.close();}});
Deno.test('sem sessão ou sem permissão recusa sem gravar',async()=>{const db=await banco();try{await db.exec("SET test.uid=''");await assertRejects(()=>pdf(db));await db.exec("SET test.uid='20000000-0000-0000-0000-000000000001'; SET test.permitido='false'");await assertRejects(()=>pdf(db));assertEquals((await db.query('select * from nfs_stage')).rows.length,0);}finally{await db.close();}});
Deno.test('quantidade inválida e chave inválida recusam sem gravar',async()=>{const db=await banco();try{await assertRejects(()=>pdf(db,{...nota,itens:[{...nota.itens[0],quantidade:0}]}));await assertRejects(()=>pdf(db,{...nota,chave_acesso:'123'}));assertEquals((await db.query('select * from nfs_stage')).rows.length,0);}finally{await db.close();}});
