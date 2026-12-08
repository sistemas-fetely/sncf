import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.test("recebimento ausente não compara; detalhe presente preserva volumes e termos", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE xpm_fatura(id uuid, competencia date, status text, updated_at timestamptz);
      CREATE TABLE xpm_fatura_linha(fatura_id uuid, servico_chave text, qtde_cobrada numeric, preco_cobrado numeric, valor_cobrado numeric, qtde_medida numeric, fonte_medida text, divergencia_qtde numeric, divergencia_valor numeric, status text);
      CREATE TABLE xpm_expedicao(codigo text, suprimida_em timestamptz, data_expedicao date);
      CREATE TABLE xpm_expedicao_item(expedicao_codigo text, quantidade_atendida numeric, quantidade_solicitada numeric);
      CREATE TABLE xpm_fatura_detalhe(fatura_id uuid, aba text, qtde numeric, dados jsonb, nf text);
      CREATE TABLE xpm_termo_linha(qtd_recebida numeric, data_termo date, nf_numero integer);
      CREATE TABLE importacao_nf(numero integer, volumes numeric);
      CREATE TABLE vw_xpm_fatura_expedicao_conf(fatura_id uuid, situacao text);
    `);
    await db.exec(await Deno.readTextFile(new URL('../../drizzle/migrations/0256_xpm_fatura_recebimento_sem_aba_sem_medida.sql', import.meta.url)));
    const id = '018e67b8-8e40-4e6b-9e61-b9aae321c342';
    await db.exec(`INSERT INTO xpm_fatura VALUES ('${id}', '2026-11-01', 'recebida', null);
      INSERT INTO xpm_termo_linha VALUES (680112, '2026-11-15', 1);
      INSERT INTO importacao_nf VALUES (1,6);
      INSERT INTO xpm_fatura_linha VALUES ('${id}', 'receb_unid',6,0.45,2.7,680112,'termos',-680106,-306047.7,'divergente');`);
    const conferir = () => db.query(`SELECT fn_xpm_fatura_conferir('${id}')`);
    const linha = async () => (await db.query<{ status: string; qtde_medida: string | null; divergencia_qtde: string | null; divergencia_valor: string | null; fonte_medida: string }>('SELECT status, qtde_medida::text, divergencia_qtde::text, divergencia_valor::text, fonte_medida FROM xpm_fatura_linha')).rows[0];
    await conferir();
    assertEquals(await linha(), { status: 'sem_medida', qtde_medida: null, divergencia_qtde: null, divergencia_valor: null, fonte_medida: 'aba Recebimento ausente na planilha da XPM' });
    await db.exec(`INSERT INTO xpm_fatura_detalhe VALUES ('${id}','rec',680112,null,null);`);
    await conferir();
    assertEquals((await linha()).status, 'ok');
    assertEquals((await linha()).qtde_medida, '6');
    assertEquals((await linha()).fonte_medida, 'volumes (NF de importação + aba Descarga)');
    await db.exec(`UPDATE xpm_fatura_linha SET qtde_cobrada=680112;`);
    await conferir();
    assertEquals((await linha()).status, 'ok');
    assertEquals((await linha()).qtde_medida, '680112');
    assertEquals((await linha()).fonte_medida, 'xpm_termo_linha (termos do mês)');
  } finally { await db.close(); }
});
