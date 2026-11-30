// deno test --no-config --no-lock --node-modules-dir=none --allow-read --allow-env supabase/tests/comissao-contraparte.test.ts
// PostgreSQL runs in-process and in-memory: no network or production writes.
import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ler = (path: string) => Deno.readTextFile(new URL(path, import.meta.url));
async function bancoIsolado() {
  const db = new PGlite();
  await db.exec(await ler("./fixtures/comissao-contraparte.sql"));
  await db.exec("BEGIN;" + await ler("../../drizzle/migrations/0137_comissao_contraparte_pela_nf.sql") + "COMMIT;");
  await db.exec(`
    CREATE TRIGGER comissao_documento_automatizar
    AFTER INSERT OR UPDATE OF status ON comissao_documento_fiscal
    FOR EACH ROW EXECUTE FUNCTION fn_comissao_documento_automatizar();
    CREATE TRIGGER trg_vendedor_pj_casar_comissao
    AFTER UPDATE OF parceiro_comercial_id ON vendedores
    FOR EACH ROW EXECUTE FUNCTION fn_trg_vendedor_pj_casar_comissao();
  `);
  return db;
}

Deno.test("contraparte pela NF: CNPJ, CPF e nomes inválidos usam a função SQL da migration", async () => {
  const db = await bancoIsolado();
  try {
    const { rows } = await db.query<{ nome: string; passou: boolean }>(await ler("./comissao-contraparte-chave.test.sql"));
    assertEquals(rows.length, 8);
    for (const r of rows) assertEquals(r.passou, true, r.nome);
  } finally { await db.close(); }
});

Deno.test("contraparte pela NF: trigger, portal, stage, decisão, proteção de vínculo e rollback SQL", async () => {
  const db = await bancoIsolado();
  try {
    await db.exec(await ler("./comissao-contraparte-fluxo.test.sql"));
    // The SQL cases raise on rule violations and roll back every fixture.
    const { rows } = await db.query<{ documentos: number; titulos: number; parceiros: number }>(
      "SELECT (SELECT count(*)::int FROM comissao_documento_fiscal) documentos, (SELECT count(*)::int FROM contas_pagar_receber) titulos, (SELECT count(*)::int FROM parceiros_comerciais) parceiros"
    );
    assertEquals(rows, [{ documentos: 0, titulos: 0, parceiros: 0 }]);
  } finally { await db.close(); }
});