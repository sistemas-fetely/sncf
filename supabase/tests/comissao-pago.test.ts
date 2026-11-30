// Isolated PostgreSQL: applies the actual migration; never reads/writes production.
import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
const ler = (path: string) => Deno.readTextFile(new URL(path, import.meta.url));

Deno.test("conciliado: migração retira da fila/chips/anteriores e informa pago ao portal, mesmo sem data", async () => {
  const db = new PGlite();
  try {
    await db.exec(await ler("./fixtures/comissao-pago.sql"));
    const anterior = await ler("../../drizzle/migrations/0136_comissao_fila_automacao.sql");
    await db.exec(anterior.slice(anterior.indexOf("CREATE OR REPLACE FUNCTION public.fn_comissao_fila_estado"), anterior.indexOf("CREATE OR REPLACE FUNCTION public.fn_comissao_documento_automatizar")));
    await db.exec("BEGIN;" + await ler("../../drizzle/migrations/0138_comissao_pago_conciliado.sql") + "COMMIT;");
    await db.exec(`
      INSERT INTO vendedores VALUES('00000000-0000-0000-0000-000000000001','Lucia',NULL,NULL);
      INSERT INTO contas_pagar_receber(id,status) VALUES('00000000-0000-0000-0000-000000000002','conciliado');
      INSERT INTO comissao_extrato(id,vendedor_id,competencia,competencia_apuracao,valor_total,pagar_ate,cpr_id) VALUES
      ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','2026-10-01','2026-09-01',569.73,'2026-10-15','00000000-0000-0000-0000-000000000002'),
      ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','2026-11-01','2026-10-01',723.14,'2026-11-15',NULL);
    `);
    const ciclo = await db.query("SELECT etapa,pago_em,pendencia FROM vw_comissao_extrato_ciclo WHERE cpr_id IS NOT NULL");
    assertEquals(ciclo.rows, [{ etapa: "6_pago", pago_em: null, pendencia: null }]);
    for (const view of ["vw_comissao_fila", "vw_fila_comissao_representante", "vw_fila_comissao_adm", "vw_fila_comissao_financeiro"]) {
      const r = await db.query(`SELECT count(*)::int n FROM ${view} WHERE cpr_id IS NOT NULL`);
      assertEquals(r.rows, [{ n: 0 }], view);
    }
    assertEquals((await db.query("SELECT count(*)::int n FROM vw_comissao_extrato_anterior_aberto")).rows, [{ n: 0 }]);
    const portal = await db.query<{ extratos: { pago: boolean; pago_em: string | null }[] }>("SELECT fn_portal_extratos('00000000-0000-0000-0000-000000000001') extratos");
    assertEquals(portal.rows[0].extratos[0].pago, true);
    assertEquals(portal.rows[0].extratos[0].pago_em, null);

    // Bank fact wins even before title creation and over an incorrect title-date fallback.
    await db.exec(`UPDATE contas_pagar_receber SET data_pagamento='2026-11-30';
      INSERT INTO movimentacoes_bancarias VALUES('00000000-0000-0000-0000-000000000005',NULL,NULL,'2026-10-20','debito',true);
      INSERT INTO pagamento_alocacao VALUES('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000005',569.73);`);
    const data = () => db.query("SELECT (pago_em AT TIME ZONE 'America/Sao_Paulo')::date::text data FROM vw_comissao_extrato_ciclo WHERE cpr_id IS NOT NULL");
    assertEquals((await data()).rows, [{ data: "2026-10-20" }]);
    await db.exec("INSERT INTO extrato_pagamento_item VALUES('00000000-0000-0000-0000-000000000005','2026-10-19',true)");
    assertEquals((await data()).rows, [{ data: "2026-10-19" }]);
    await db.exec("DELETE FROM pagamento_alocacao; UPDATE movimentacoes_bancarias SET conta_pagar_id='00000000-0000-0000-0000-000000000002'");
    assertEquals((await data()).rows, [{ data: "2026-10-19" }]);
    await db.exec("DELETE FROM movimentacoes_bancarias");
    assertEquals((await data()).rows, [{ data: "2026-11-30" }]);
    await db.exec("UPDATE contas_pagar_receber SET data_pagamento=NULL,pago_em='2026-10-20T12:00:00Z'");
    assertEquals((await data()).rows, [{ data: "2026-10-20" }]);
  } finally { await db.close(); }
});