import { assert, assertEquals } from "jsr:@std/assert@1";
import { executarDesfazer, M_ARQUIVAR, M_PUBLICAR, M_SET, Q_PAI, Q_SKU, type Gql, type Membro } from "./desfazer.ts";

const PAI = "gid://shopify/Product/1";
function mock(paiStatus: string, falharSku?: string) {
  const criados: { sku: string; status: string; input: any }[] = [];
  const chamadas: string[] = [];
  let arquivado = false;
  const gql: Gql = (q, v: any) => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data, errors: null });
    if (q === Q_PAI) { chamadas.push("pai"); return ok({ product: { id: PAI, title: "Vela Frost", status: arquivado ? "ARCHIVED" : paiStatus, vendor: "Fetély", productType: "Vela", templateSuffix: "vela", tags: ["t"],
      collections: { nodes: [{ id: "gid://shopify/Collection/9" }] }, resourcePublications: { nodes: [{ publication: { id: "gid://shopify/Publication/7" }, isPublished: true }] },
      variants: { nodes: ["A", "B", "C"].map((s) => ({ id: `gid://v/${s}`, sku: s, barcode: `789${s}`, price: "9.90", inventoryItem: { id: `gid://i/${s}`, tracked: true, measurement: { weight: { unit: "GRAMS", value: 16 } } }, media: { nodes: s === "A" ? [{ image: { url: "https://cdn/a.jpg" } }] : [] } })) } } }); }
    if (q === Q_SKU) { const sku = /sku:"(.+)"/.exec(v.q)![1]; const c = criados.find((x) => x.sku === sku);
      return ok({ productVariants: { nodes: [{ id: `gid://v/${sku}`, sku, product: { id: PAI, status: paiStatus } }, ...(c ? [{ id: `gid://nv/${sku}`, sku, inventoryItem: { id: `gid://ni/${sku}` }, product: { id: `gid://p/${sku}`, status: c.status } }] : [])] } }); }
    if (q === M_SET) { const sku = v.input.variants[0].sku; chamadas.push(`criar ${sku}`);
      if (sku === falharSku) return ok({ productSet: { product: null, userErrors: [{ message: "falha simulada" }] } });
      criados.push({ sku, status: v.input.status, input: v.input });
      return ok({ productSet: { product: { id: `gid://p/${sku}`, status: v.input.status, variants: { nodes: [{ id: `gid://nv/${sku}`, inventoryItem: { id: `gid://ni/${sku}` } }] } }, userErrors: [] } }); }
    if (q === M_PUBLICAR) { chamadas.push(`publicar ${v.id}`); return ok({ publishablePublish: { userErrors: [] } }); }
    if (q === M_ARQUIVAR) { chamadas.push("arquivar"); arquivado = true; return ok({ productUpdate: { product: { id: PAI, status: "ARCHIVED" }, userErrors: [] } }); }
    throw new Error("query inesperada");
  };
  return { gql, criados, chamadas, get arquivado() { return arquivado; } };
}
const membros: Membro[] = ["A", "B", "C"].map((s) => ({ sku: s, sku_shopify: s, titulo: `Vela ${s}`, fotos_sncf: [`https://sncf/${s}.jpg`] }));

Deno.test("sucesso: cria 3 soltos em rascunho, copia dados e só depois arquiva o pai", async () => {
  const m = mock("DRAFT");
  const r = await executarDesfazer(m.gql, { pai_id: PAI, membros, modo: "rascunho", locais: ["10"] });
  assert(r.ok); assertEquals(r.soltos.length, 3); assert(m.arquivado);
  assertEquals(m.chamadas.at(-1), "arquivar");
  const a = m.criados[0].input;
  assertEquals([a.title, a.status, a.vendor, a.productType, a.templateSuffix, a.tags, a.collections], ["Vela A", "DRAFT", "Fetély", "Vela", "vela", ["t"], ["gid://shopify/Collection/9"]]);
  assertEquals([a.variants[0].sku, a.variants[0].barcode, a.variants[0].price], ["A", "789A", "9.90"]);
  assertEquals(a.files.map((f: any) => f.originalSource), ["https://cdn/a.jpg"]); // foto da variante
  assertEquals(m.criados[1].input.files.map((f: any) => f.originalSource), ["https://sncf/B.jpg"]); // reserva SNCF
});

Deno.test("falha no meio: não arquiva o pai; retomada completa sem duplicar", async () => {
  const m = mock("DRAFT", "B");
  const r1 = await executarDesfazer(m.gql, { pai_id: PAI, membros, modo: "rascunho", locais: [] });
  assert(!r1.ok); assertEquals(r1.etapa, "criar_solto"); assertEquals(r1.soltos.map((s) => s.sku), ["A"]); assertEquals(r1.faltam, ["B", "C"]);
  assert(!m.arquivado); assert(!m.chamadas.includes("arquivar"));
  const ok = mock("DRAFT"); ok.criados.push(...m.criados);
  const r2 = await executarDesfazer(ok.gql, { pai_id: PAI, membros, modo: "rascunho", locais: [] });
  assert(r2.ok);
  assertEquals(r2.soltos.find((s) => s.sku === "A")!.reaproveitado, true);
  assertEquals(ok.chamadas.filter((c) => c.startsWith("criar")), ["criar B", "criar C"]);
});

Deno.test("pai ativo + soltos ativos: nascem ACTIVE e herdam canais", async () => {
  const m = mock("ACTIVE");
  const r = await executarDesfazer(m.gql, { pai_id: PAI, membros, modo: "ativo", locais: [] });
  assert(r.ok); assert(m.criados.every((c) => c.status === "ACTIVE"));
  assertEquals(m.chamadas.filter((c) => c.startsWith("publicar")).length, 3);
});

Deno.test("pai ativo + rascunho (padrão): nascem DRAFT e sem publicar canais", async () => {
  const m = mock("ACTIVE");
  const r = await executarDesfazer(m.gql, { pai_id: PAI, membros, modo: "rascunho", locais: [] });
  assert(r.ok); assert(m.criados.every((c) => c.status === "DRAFT"));
  assertEquals(m.chamadas.filter((c) => c.startsWith("publicar")).length, 0);
});
