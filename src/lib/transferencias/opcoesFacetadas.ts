/**
 * Filtros encadeados: as opções de cada faceta vêm das linhas que passam por todos os
 * OUTROS filtros (não pelo próprio), com contagem; opção com 0 só aparece se já marcada.
 */
export function opcoesFacetadas<L, K extends string>(
  linhas: L[],
  facetas: Record<K, { valor: (l: L) => string; selecionados: string[] }>,
  passaBase: (l: L) => boolean,
): Record<K, { valor: string; qtd: number }[]> {
  const chaves = Object.keys(facetas) as K[];
  const passa = (l: L, exceto: K) => chaves.every((k) => k === exceto || !facetas[k].selecionados.length || facetas[k].selecionados.includes(facetas[k].valor(l)));
  const base = linhas.filter(passaBase);
  const out = {} as Record<K, { valor: string; qtd: number }[]>;
  for (const k of chaves) {
    const cont = new Map<string, number>();
    for (const l of base) if (passa(l, k)) { const v = facetas[k].valor(l); cont.set(v, (cont.get(v) ?? 0) + 1); }
    for (const s of facetas[k].selecionados) if (!cont.has(s)) cont.set(s, 0);
    out[k] = [...cont].map(([valor, qtd]) => ({ valor, qtd })).sort((a, b) => a.valor.localeCompare(b.valor, "pt-BR"));
  }
  return out;
}
