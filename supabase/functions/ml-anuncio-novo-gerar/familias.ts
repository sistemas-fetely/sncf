// Shared by preview UI and generation; no marketplace group field is invented.
export interface CorFamilia {
  sku: string; aba: string; categoria_path: string; titulo: string;
  cor_variacao: string | null; precos: Record<string, number | null>;
}
export const chaveFamilia = (l: Pick<CorFamilia, 'aba' | 'categoria_path' | 'titulo'>) => JSON.stringify([l.aba, l.categoria_path, l.titulo.trim()]);
const corNormalizada = (s: string) => s.trim().toLocaleLowerCase('pt-BR');
export function familiasPorTitulo<T extends CorFamilia>(linhas: T[]) {
  const grupos = new Map<string, T[]>();
  for (const l of linhas) { const k = chaveFamilia(l); grupos.set(k, [...(grupos.get(k) ?? []), l]); }
  return [...grupos.entries()].map(([id, cores]) => {
    const bloqueios: string[] = [];
    const vistos = new Set<string>();
    for (const l of cores) {
      const c = corNormalizada(l.cor_variacao ?? '');
      if (!c) bloqueios.push('cor vazia em Varia por');
      else if (vistos.has(c)) bloqueios.push(`cores com o mesmo valor em Varia por: ${l.cor_variacao}`);
      vistos.add(c);
    }
    const canais = new Set(cores.flatMap(l => Object.keys(l.precos)));
    const precoDiferente = [...canais].some(c => new Set(cores.map(l => l.precos[c]).filter(v => v != null)).size > 1);
    return { id, titulo: cores[0]?.titulo ?? '', cores: ordenarCores(cores), bloqueios: [...new Set(bloqueios)], precoDiferente };
  }).sort((a, b) => comparar(a.titulo, b.titulo) || comparar(a.id, b.id));
}
const comparar = (a: string, b: string) => a.localeCompare(b, 'pt-BR');
export function ordenarCores<T extends CorFamilia>(linhas: T[]): T[] {
  return [...linhas].sort((a, b) => comparar(a.aba, b.aba) || comparar(a.categoria_path, b.categoria_path) || comparar(a.titulo.trim(), b.titulo.trim()) || comparar(a.cor_variacao ?? '', b.cor_variacao ?? '') || comparar(a.sku, b.sku));
}
export function coresAnunciadasFora<T extends CorFamilia>(familia: Pick<CorFamilia, 'aba' | 'categoria_path' | 'titulo'>, anunciadas: (T & { titulo_anuncio: string | null })[]): number {
  return new Set(anunciadas.filter(l => chaveFamilia(l) === chaveFamilia(familia) && l.titulo_anuncio?.trim() !== familia.titulo.trim()).map(l => l.sku)).size;
}