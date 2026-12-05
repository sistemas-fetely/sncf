import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
const ler = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
const ONTEM = "(now() AT TIME ZONE 'America/Sao_Paulo')::date - 1";
async function banco() {
  const db = new PGlite();
  await db.exec(await ler('./fixtures/orfaos-venda-safrapay.sql'));
  await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0202_orfaos_venda_safrapay.sql') + 'COMMIT;');
  return db;
}
const venda = (db: PGlite, nsu: string, valor: number, hora = '14.00.00', dia = ONTEM) =>
  db.exec(`INSERT INTO safrapay_venda(nsu,data_venda,hora,modalidade,produto,parcelas,valor_bruto,valor_liquido) VALUES ('${nsu}',${dia},'${hora}','PIX','PIX',1,${valor},${valor})`);
const link = (db: PGlite, id: string, valor: number, hhmm = '14:05', nsu = 'uuid-' + id) =>
  db.exec(`INSERT INTO pagamento_link(id,valor,valor_pago,pago_em,nsu) VALUES ('${id}',${valor},${valor},((${ONTEM}) + time '${hhmm}') AT TIME ZONE 'America/Sao_Paulo','${nsu}')`);
const vinculo = async (db: PGlite, nsu: string) => (await db.query<{ origem: string }>('SELECT origem FROM fn_safrapay_venda_vinculo($1)', [nsu])).rows[0]?.origem ?? null;
const fila = async (db: PGlite) => (await db.query<{ nsu: string }>('SELECT nsu FROM fn_safrapay_vendas_orfas()')).rows.map(r => r.nsu);
const L1 = '00000000-0000-0000-0000-000000000001', L2 = '00000000-0000-0000-0000-000000000002';

Deno.test('link pago com mesmo valor e horário (±10 min) vincula 1 para 1 ao importar a venda e ao pagar o link', async () => {
  const db = await banco(); try {
    await link(db, L1, 100); await venda(db, '111', 100.005);
    assertEquals(await vinculo(db, '111'), 'valor_horario');
    await venda(db, '222', 50, '09.00.00');
    assertEquals(await vinculo(db, '222'), null);
    await link(db, L2, 50, '08:52');
    assertEquals(await vinculo(db, '222'), 'valor_horario');
    assertEquals(await fila(db), []);
  } finally { await db.close(); }
});

Deno.test('dois links com o mesmo valor na janela não vinculam e a venda vai para a fila com os candidatos', async () => {
  const db = await banco(); try {
    await link(db, L1, 80, '14:02'); await link(db, L2, 80, '14:07'); await venda(db, '333', 80);
    assertEquals(await vinculo(db, '333'), null);
    const r = (await db.query<{ nsu: string; links_ambiguos: unknown[] }>('SELECT nsu, links_ambiguos FROM fn_safrapay_vendas_orfas()')).rows;
    assertEquals(r.map(x => x.nsu), ['333']); assertEquals(r[0].links_ambiguos.length, 2);
    await venda(db, '334', 30); await venda(db, '335', 30, '14.03.00'); await db.exec(`DELETE FROM pagamento_link`);
    await link(db, L1, 30);
    assertEquals([await vinculo(db, '334'), await vinculo(db, '335')], [null, null]);
  } finally { await db.close(); }
});

Deno.test('NSU tem prioridade sobre valor/horário e nunca é sobrescrito', async () => {
  const db = await banco(); try {
    await db.exec(`INSERT INTO captura_cartao(pedido_id,nsu) VALUES (gen_random_uuid(),'000444')`);
    await link(db, L1, 70); await venda(db, '444', 70);
    assertEquals(await vinculo(db, '444'), 'captura_nsu');
    assertEquals((await db.query<{ n: number }>('SELECT count(*)::int n FROM safrapay_venda_vinculo')).rows[0].n, 0);
  } finally { await db.close(); }
});

Deno.test('venda sem vínculo só entra na fila no D+1', async () => {
  const db = await banco(); try {
    await venda(db, '555', 12, '10.00.00', "(now() AT TIME ZONE 'America/Sao_Paulo')::date");
    await venda(db, '556', 13);
    assertEquals(await fila(db), ['556']);
  } finally { await db.close(); }
});

Deno.test('atribuir ao pedido confirma pela porta da VD e tira da fila; candidato único aparece como sugestão', async () => {
  const db = await banco(); try {
    await db.exec(`INSERT INTO pedidos(id,id_externo,origem,regra_pagamento_id,estagio,recebido_em,valor_bruto) VALUES
      ('00000000-0000-0000-0000-0000000000b1','VD-9001','venda_direta','00000000-0000-0000-0000-0000000000aa','aguardando_pagamento',now() - interval '1 day',99.9)`);
    await venda(db, '666', 99.9);
    const c = (await db.query<{ n_candidatos: number }>('SELECT n_candidatos FROM fn_safrapay_vendas_orfas()')).rows;
    assertEquals(c, [{ n_candidatos: 1 }]);
    await db.query(`SELECT fn_safrapay_venda_atribuir('666','00000000-0000-0000-0000-0000000000b1',NULL)`);
    assertEquals((await db.query('SELECT nsu_maquininha, estagio FROM pedidos')).rows, [{ nsu_maquininha: '666', estagio: 'pago' }]);
    assertEquals(await vinculo(db, '666'), 'pedido_nsu_maquininha');
    assertEquals(await fila(db), []);
    await assertRejects(() => db.query(`SELECT fn_safrapay_venda_atribuir('666','00000000-0000-0000-0000-0000000000b1',NULL)`), Error, 'já tem vínculo');
  } finally { await db.close(); }
});

Deno.test('"Não é recebível" tira da fila e desfazer devolve', async () => {
  const db = await banco(); try {
    await venda(db, '777', 5);
    const r = (await db.query<{ r: { ok: boolean } }>(`SELECT fn_safrapay_venda_nao_recebivel('777','outro_classificado','teste da maquininha') r`)).rows[0].r;
    assertEquals(r.ok, true); assertEquals(await fila(db), []);
    const curto = (await db.query<{ r: { ok: boolean } }>(`SELECT fn_safrapay_venda_nao_recebivel('777','outro_classificado','x') r`)).rows[0].r;
    assertEquals(curto.ok, false);
    await db.query(`SELECT fn_safrapay_venda_nao_recebivel_desfazer('777')`);
    assertEquals(await fila(db), ['777']);
  } finally { await db.close(); }
});
