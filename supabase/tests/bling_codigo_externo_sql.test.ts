import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.test("função fiscal devolve código externo e nunca cai no SKU interno", async () => {
  const db = new PGlite();
  try {
    await db.exec("CREATE TABLE sncf_produtos (sku text PRIMARY KEY, codigo_externo text);");
    await db.exec(await Deno.readTextFile(new URL("../../drizzle/migrations/0251_bling_codigo_externo_fail_loud.sql", import.meta.url)));
    await db.exec("INSERT INTO sncf_produtos VALUES ('INTERNO/02169', '02169'), ('SEM-CODIGO', null);");
    assertEquals((await db.query<{ r: string }>("SELECT fn_produto_codigo_externo('INTERNO/02169') r")).rows[0].r, "02169");
    assertEquals((await db.query<{ r: string }>("SELECT fn_produto_codigo_externo('02169') r")).rows[0].r, "02169");
    await assertRejects(() => db.query("SELECT fn_produto_codigo_externo('SEM-CODIGO')"), Error, "sem codigo_externo");
    await assertRejects(() => db.query("SELECT fn_produto_codigo_externo('DESCONHECIDO')"), Error, "item recusado");
  } finally {
    await db.close();
  }
});
