import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.test("recebimento de 966,89 liquida acerto e registra origem CONCILIACAO permitida", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE consignado_acerto (id int, parceiro_id int, status text, valor_total numeric,
        data_liquidacao date, updated_at timestamptz, titulo_id int, numero text);
      CREATE TABLE conta_cliente_lancamento (id int, parceiro_id int, tipo text, valor numeric, data_recebimento date);
      CREATE TABLE evento_titulo (titulo_id int, tipo_evento text, ator text, origem text,
        payload jsonb, CONSTRAINT evento_titulo_origem_check CHECK
        (origem IN ('SNCF','BLING','MANUAL','CONCILIACAO','JURIDICO')));
      BEGIN;
    `);
    await db.exec(await Deno.readTextFile(new URL("../../drizzle/migrations/0181_ccl_liquida_acerto_origem_conciliacao.sql", import.meta.url)));
    await db.exec(`COMMIT;
      CREATE TRIGGER liquida AFTER INSERT ON conta_cliente_lancamento FOR EACH ROW
        EXECUTE FUNCTION public.trg_fn_ccl_liquida_acerto();
      BEGIN;
      INSERT INTO consignado_acerto VALUES (1,2,'confirmado',966.89,NULL,NULL,3,'ACE-TESTE');
      INSERT INTO conta_cliente_lancamento VALUES (4,2,'recebimento',966.89,'2026-12-03');
    `);
    assertEquals((await db.query("SELECT status, data_liquidacao::text FROM consignado_acerto")).rows,
      [{ status: "liquidado", data_liquidacao: "2026-12-03" }]);
    assertEquals((await db.query("SELECT origem, tipo_evento, payload->>'valor' AS valor FROM evento_titulo")).rows,
      [{ origem: "CONCILIACAO", tipo_evento: "acerto_consignado_liquidado", valor: "966.89" }]);
    await db.exec("ROLLBACK;");
    assertEquals((await db.query("SELECT count(*)::int n FROM evento_titulo")).rows, [{ n: 0 }]);
  } finally { await db.close(); }
});