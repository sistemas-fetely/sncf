import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { normalizarVariantesShopify } from "./shopify-variante.ts";

function cliente(mapa: Record<string, string>) {
  const chamados: string[] = [];
  return {
    chamados,
    rpc(_nome: string, args: { p_codigo: string }) {
      chamados.push(args.p_codigo);
      return Promise.resolve({ data: mapa[args.p_codigo] ?? null, error: null });
    },
  };
}

Deno.test("variante guarda o código cru da loja e o SKU interno resolvido", async () => {
  const sb = cliente({ "01853": "PRARASGRABOR.MO/01853" });
  const [v] = await normalizarVariantesShopify(sb, [{
    id: 123,
    sku: "01853",
    barcode: "7891234567890",
    price: "39.90",
  }]);
  assertEquals(v, {
    id: 123,
    sku: "PRARASGRABOR.MO/01853",
    sku_loja: "01853",
    barcode: "7891234567890",
    price: "39.90",
  });
  assertEquals(sb.chamados, ["01853"]);
});

Deno.test("código desconhecido não some; vazio não gera falsa identidade", async () => {
  const sb = cliente({});
  const saida = await normalizarVariantesShopify(sb, [
    { id: 1, sku: "CODIGO-NOVO" },
    { id: 2, sku: "   " },
    { id: 3 },
  ]);
  assertEquals(saida.map((v) => [v.sku, v.sku_loja]), [
    ["CODIGO-NOVO", "CODIGO-NOVO"],
    [null, null],
    [null, null],
  ]);
  assertEquals(sb.chamados, ["CODIGO-NOVO"]);
});

Deno.test("códigos repetidos são resolvidos uma única vez", async () => {
  const sb = cliente({ "01491": "PRTSBRPQ.AG.20/01491" });
  const saida = await normalizarVariantesShopify(sb, [{ sku: "01491" }, { sku: "01491" }]);
  assertEquals(saida.map((v) => v.sku), ["PRTSBRPQ.AG.20/01491", "PRTSBRPQ.AG.20/01491"]);
  assertEquals(sb.chamados, ["01491"]);
});
