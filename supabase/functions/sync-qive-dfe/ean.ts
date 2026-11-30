/** Preserve the issuer's GTIN string, including leading zeros. */
export function eanItemNfe(xmlItem: string): string | null {
  const tag = (nome: string) => xmlItem.match(new RegExp(`<${nome}>\\s*([^<]*)<\\/${nome}>`))?.[1]?.trim() ?? null;
  const valido = (v: string | null) => v && v.toUpperCase() !== "SEM GTIN" ? v : null;
  return valido(tag("cEAN")) ?? valido(tag("cEANTrib"));
}