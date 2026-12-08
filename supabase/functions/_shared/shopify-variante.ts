import { mapaSkuPorCodigo } from "./produto-codigo.ts";

// deno-lint-ignore no-explicit-any
type Sb = any;
export type VarianteShopify = Record<string, unknown>;

/**
 * Separa a identidade interna (`sku`) do código observado na loja (`sku_loja`).
 * Código desconhecido permanece como veio, para não desaparecer da conciliação.
 */
export async function normalizarVariantesShopify(
  sb: Sb,
  variantes: unknown,
): Promise<VarianteShopify[]> {
  const lista = Array.isArray(variantes) ? variantes as VarianteShopify[] : [];
  const internos = await mapaSkuPorCodigo(
    sb,
    lista.map((v) => String(v?.sku ?? "")),
  );

  return lista.map((v) => {
    const bruto = String(v?.sku ?? "").trim();
    const skuLoja = bruto || null;
    const interno = skuLoja ? internos.get(skuLoja) : null;
    return {
      ...v,
      sku: skuLoja ? (interno ?? skuLoja) : null,
      sku_loja: skuLoja,
    };
  });
}
