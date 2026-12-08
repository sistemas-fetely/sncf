import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

async function banco() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE sncf_produtos (
      sku text PRIMARY KEY, codigo_externo text, cod_cadastro text, nome_comercial text,
      fase text, colecao text, ativo boolean, preco_site numeric, ean text,
      peso_g numeric, marca text, canal_venda text
    );
    CREATE TABLE shopify_produtos (
      shopify_id text, status text, has_variants_that_requires_components boolean,
      variants jsonb, vendor text
    );
    CREATE TABLE shopify_variante_peso (inventory_item_id text, peso_g numeric);
    CREATE TABLE divergencia_regra (slug text, superficie text);
    CREATE TABLE bling_produto_sync_execucao (id integer, status text, criado_em timestamptz);
    CREATE TABLE bling_produto_sync_item (
      execucao_id integer, sku text, campo text, valor_bling jsonb, valor_sncf jsonb, status text
    );
    INSERT INTO divergencia_regra VALUES ('shopify_cadastro_difere', 'divergencias');
    INSERT INTO sncf_produtos VALUES (
      'PRARASGRABOR.MO/01853', '01853', '01853', 'Produto teste', 'ativo', 'Mosaïque',
      true, 39.90, '7891234567890', 100, 'Fetely', null
    );
  `);
  const migracao = await Deno.readTextFile(new URL("../../drizzle/migrations/0252_shopify_sku_loja_conciliacao.sql", import.meta.url));
  const inicio = migracao.indexOf("CREATE OR REPLACE FUNCTION public.fn_conciliacao_divergencia_celulas");
  const fim = migracao.indexOf("CREATE OR REPLACE VIEW public.vw_shopify_variante");
  await db.exec(migracao.slice(inicio, fim));
  return db;
}

async function gravarVariante(db: PGlite, variante: Record<string, unknown>, peso = 100) {
  await db.exec("DELETE FROM shopify_produtos; DELETE FROM shopify_variante_peso;");
  await db.query("INSERT INTO shopify_produtos VALUES ('sp1', 'active', false, $1::jsonb, 'Fetely')", [JSON.stringify([variante])]);
  await db.query("INSERT INTO shopify_variante_peso VALUES ('inv1', $1)", [peso]);
}

async function celulas(db: PGlite) {
  return (await db.query<{ campo: string; valor_destino: string | null }>(
    "SELECT campo, valor_destino FROM fn_conciliacao_divergencia_celulas('shopify') ORDER BY campo",
  )).rows;
}

const correta = {
  id: "v1",
  sku: "PRARASGRABOR.MO/01853",
  sku_loja: "01853",
  barcode: "7891234567890",
  price: "39.90",
  inventory_item_id: "inv1",
};

Deno.test("SKU interno + sku_loja igual ao externo: zero divergência de SKU e demais campos comparados", async () => {
  const db = await banco();
  try {
    await gravarVariante(db, correta);
    assertEquals(await celulas(db), []);

    await gravarVariante(db, { ...correta, price: "40.00", barcode: "7899999999999" }, 102);
    assertEquals((await celulas(db)).map((c) => c.campo), ["Código de barras", "Peso (g)", "Preço"]);
  } finally {
    await db.close();
  }
});

Deno.test("sku_loja vazio não acusa SKU; código externo legado ainda encontra a variante", async () => {
  const db = await banco();
  try {
    await gravarVariante(db, { ...correta, sku_loja: null });
    assertEquals(await celulas(db), []);

    await gravarVariante(db, { ...correta, sku: "01853", sku_loja: "", price: "41.00" });
    assertEquals((await celulas(db)).map((c) => c.campo), ["Preço"]);
  } finally {
    await db.close();
  }
});

Deno.test("sku_loja realmente diferente gera divergência com o valor cru da loja", async () => {
  const db = await banco();
  try {
    await gravarVariante(db, { ...correta, sku_loja: "CODIGO-ERRADO" });
    assertEquals(await celulas(db), [{ campo: "SKU do anúncio", valor_destino: "CODIGO-ERRADO" }]);
  } finally {
    await db.close();
  }
});
