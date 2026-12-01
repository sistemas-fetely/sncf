export type IdentidadeProduto = { sku: string; codigo_externo?: string | null };
/** Espelhos legados têm SKU interno; novos anúncios têm apenas código externo. */
export function anuncioCasaProduto(codigo: string | null, p: IdentidadeProduto): boolean {
  return !!codigo && (codigo === p.sku || (!!p.codigo_externo && codigo === p.codigo_externo));
}