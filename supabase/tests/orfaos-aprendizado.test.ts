// Executes the actual migrations and production RPCs in isolated PostgreSQL.
import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
const ler = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const CONTA = id(100), OUTRA = id(101), MOV = id(1);
type Res = { ok?: boolean; erro?: string; regra_id?: string; aplicadas?: number; casam_sem_classe?: number; valor_total?: number; casam_com_dono?: number };
async function preparar() {
  const db = new PGlite();
  await db.exec(await ler("./fixtures/orfaos-aprendizado.sql"));
  await db.exec("BEGIN;" + await ler("../../drizzle/migrations/0172_orfaos_nao_recebivel_aprende.sql") + await ler("../../drizzle/migrations/0173_orfaos_regra_exige_conta.sql") + "COMMIT;");
  await db.exec(`INSERT INTO movimentacoes_bancarias(id,conta_bancaria_id,descricao,valor,tipo) VALUES
    ('${MOV}','${CONTA}','RESGATE COMPROMISSADA 03/12/2026',100,'credito'),
    ('${id(2)}','${CONTA}','RESGATE COMPROMISSADA 02/12/2026',50,'credito'),
    ('${id(3)}','${OUTRA}','RESGATE COMPROMISSADA 03/12/2026',500,'credito'),
    ('${id(4)}','${CONTA}','OUTRO LANÇAMENTO',20,'credito');`);
  return db;
}
async function aprender(db: PGlite, padrao = " resgate compromissada ", aprender = true) {
  return (await db.query<{ r: Res }>("SELECT fn_orfao_nao_recebivel($1,'movimento_interno','resgate da aplicação',$2,$3) r", [MOV, aprender, padrao])).rows[0].r;
}

Deno.test("sem aprender: chamada de três argumentos preserva saída manual e não cria regra", async () => {
  const db = await preparar();
  try {
    const r = (await db.query<{ r: Res }>(`SELECT fn_orfao_nao_recebivel('${MOV}','movimento_interno','resgate da aplicação') r`)).rows[0].r;
    assertEquals(r.ok, true); assertEquals(r.regra_id, undefined);
    assertEquals((await db.query("SELECT count(*)::int n FROM regras_classificacao_extrato")).rows, [{ n: 0 }]);
    assertEquals((await db.query(`SELECT classe_definida_por,conciliado,inconsistencia_motivo FROM movimentacoes_bancarias WHERE id='${MOV}'`)).rows,
      [{ classe_definida_por: "manual_p5", conciliado: true, inconsistencia_motivo: "nao_recebivel: resgate da aplicação" }]);
    assertEquals((await db.query(`SELECT classe FROM movimentacoes_bancarias WHERE id='${id(2)}'`)).rows, [{ classe: null }]);
  } finally { await db.close(); }
});

for (const padrao of ["ABCDE", "ABC123", "  "]) {
  Deno.test(`rejeita padrão inválido ${JSON.stringify(padrao)} sem tirar da fila`, async () => {
    const db = await preparar();
    try {
      const r = await aprender(db, padrao); assertEquals(r.ok, false);
      assertEquals(r.erro, "Texto da regra curto demais — use um trecho que identifique só esse tipo de lançamento.");
      assertEquals((await db.query(`SELECT classe FROM movimentacoes_bancarias WHERE id='${MOV}'`)).rows, [{ classe: null }]);
    } finally { await db.close(); }
  });
}

Deno.test("rejeita texto ausente na própria descrição", async () => {
  const db = await preparar();
  try { const r = await aprender(db, "OUTRO LANÇAMENTO"); assertEquals(r.ok, false); assert(r.erro?.includes("não está na descrição")); }
  finally { await db.close(); }
});

for (const [tabela, coluna] of [["adiantamento_cliente", "movimentacao_origem_id"], ["titulo_a_receber", "movimentacao_baixa_id"], ["conta_cliente_lancamento", "movimentacao_id"], ["haver_cliente", "movimentacao_origem_id"], ["safrapay_liquidacao", "movimentacao_id"], ["titulo_movimentacao_rateio", "movimentacao_id"]]) {
  Deno.test(`bloqueia padrão que alcança crédito com dono em ${tabela}`, async () => {
    const db = await preparar();
    try {
      // Owned credit may already be classified: it still blocks hiding sales.
      await db.exec(`INSERT INTO ${tabela}(${coluna}) VALUES('${id(2)}'); UPDATE movimentacoes_bancarias SET classe='aporte' WHERE id='${id(2)}';`);
      const previa = (await db.query<{ r: Res }>(`SELECT fn_orfao_padrao_previa('${MOV}','RESGATE COMPROMISSADA') r`)).rows[0].r;
      assertEquals(previa.casam_com_dono, 1);
      const r = await aprender(db); assertEquals(r.ok, false); assert(r.erro?.includes("1 créditos"));
      assertEquals((await db.query("SELECT count(*)::int n FROM regras_classificacao_extrato")).rows, [{ n: 0 }]);
      assertEquals((await db.query(`SELECT classe FROM movimentacoes_bancarias WHERE id='${MOV}'`)).rows, [{ classe: null }]);
    } finally { await db.close(); }
  });
}

Deno.test("prévia somente leitura e aplicação restrita à conta, sem duplicatas ou classes existentes", async () => {
  const db = await preparar();
  try {
    await db.exec(`INSERT INTO movimentacoes_bancarias(id,conta_bancaria_id,descricao,valor,tipo,classe,duplicada_de) VALUES
      ('${id(5)}','${CONTA}','RESGATE COMPROMISSADA',200,'credito','aporte',NULL),
      ('${id(6)}','${CONTA}','RESGATE COMPROMISSADA',300,'credito',NULL,'${id(2)}');
      INSERT INTO regras_classificacao_extrato(ordem,ativo,padrao) VALUES(19,false,'ANTIGA');`);
    const antes = (await db.query<Record<string, unknown>>("SELECT * FROM movimentacoes_bancarias ORDER BY id")).rows;
    const previa = (await db.query<{ r: Res }>(`SELECT fn_orfao_padrao_previa('${MOV}',' resgate compromissada ') r`)).rows[0].r;
    assertEquals(previa, { casam_sem_classe: 2, valor_total: 150, casam_com_dono: 0 });
    assertEquals((await db.query("SELECT * FROM movimentacoes_bancarias ORDER BY id")).rows, antes);
    const r = await aprender(db); assertEquals(r.ok, true); assertEquals(r.aplicadas, 1); assert(r.regra_id);
    assertEquals((await db.query("SELECT campo_alvo,operador,padrao,classe_destino,conta_bancaria_id,ordem,ativo,tipo_meio_destino,descricao_regra FROM regras_classificacao_extrato WHERE ativo")).rows,
      [{ campo_alvo: "descricao", operador: "contem", padrao: "RESGATE COMPROMISSADA", classe_destino: "movimento_interno", conta_bancaria_id: CONTA, ordem: 20, ativo: true, tipo_meio_destino: "rendimento", descricao_regra: "Aprendida em Órfãos: resgate da aplicação" }]);
    assertEquals((await db.query(`SELECT classe_definida_por,conciliado,regra_aplicada_id,tipo_meio FROM movimentacoes_bancarias WHERE id='${id(2)}'`)).rows,
      [{ classe_definida_por: "regra_p1", conciliado: false, regra_aplicada_id: r.regra_id, tipo_meio: "rendimento" }]);
    for (const n of [3, 4, 5, 6]) assertEquals((await db.query(`SELECT * FROM movimentacoes_bancarias WHERE id='${id(n)}'`)).rows[0], antes.find((m) => m.id === id(n)));
    assertEquals((await db.query(`SELECT classe_definida_por,conciliado FROM movimentacoes_bancarias WHERE id='${MOV}'`)).rows, [{ classe_definida_por: "manual_p5", conciliado: true }]);
  } finally { await db.close(); }
});

Deno.test("desfazer só reabre a movimentação e regra segue ativa para importações futuras", async () => {
  const db = await preparar();
  try {
    const r = await aprender(db); assertEquals(r.ok, true);
    await db.query(`SELECT fn_orfao_nao_recebivel_desfazer('${MOV}')`);
    assertEquals((await db.query(`SELECT classe,conciliado FROM movimentacoes_bancarias WHERE id='${MOV}'`)).rows, [{ classe: null, conciliado: false }]);
    assertEquals((await db.query("SELECT ativo FROM regras_classificacao_extrato")).rows, [{ ativo: true }]);
    await db.exec(`INSERT INTO movimentacoes_bancarias(id,conta_bancaria_id,descricao,valor,tipo) VALUES('${id(7)}','${CONTA}','RESGATE COMPROMISSADA 04/12/2026',40,'credito');`);
    await db.query("SELECT fn_regras_aplicar()");
    assertEquals((await db.query(`SELECT classe,regra_aplicada_id FROM movimentacoes_bancarias WHERE id='${id(7)}'`)).rows, [{ classe: "movimento_interno", regra_aplicada_id: r.regra_id }]);
  } finally { await db.close(); }
});

Deno.test("outras classes não definem tipo de rendimento", async () => {
  const db = await preparar();
  try {
    await db.query(`SELECT fn_orfao_nao_recebivel('${MOV}','aporte','aporte do sócio',true,'RESGATE COMPROMISSADA')`);
    assertEquals((await db.query("SELECT tipo_meio_destino FROM regras_classificacao_extrato")).rows, [{ tipo_meio_destino: null }]);
  } finally { await db.close(); }
});

Deno.test("sem conta: aprendizado recusado mas saída individual preservada", async () => {
  const db = await preparar();
  try {
    await db.exec(`UPDATE movimentacoes_bancarias SET conta_bancaria_id=NULL WHERE id='${MOV}'`);
    assertEquals((await aprender(db)).ok, false);
    assertEquals((await aprender(db, "RESGATE COMPROMISSADA", false)).ok, true);
  } finally { await db.close(); }
});

Deno.test("prévia e gravação mantêm a permissão de conciliação", async () => {
  const db = await preparar();
  try {
    await db.exec(`SET test.uid='${id(500)}'; SET test.permitido='false';`);
    await assertRejects(() => db.query(`SELECT fn_orfao_padrao_previa('${MOV}','RESGATE COMPROMISSADA')`), Error, "Sem permissao (acao.fin_conciliar)");
    await assertRejects(() => aprender(db), Error, "Sem permissao (acao.fin_conciliar)");
    assertEquals((await db.query("SELECT count(*)::int n FROM regras_classificacao_extrato")).rows, [{ n: 0 }]);
  } finally { await db.close(); }
});