// Destinos › Shopee: cartões e seleção da prévia do gerador (edge shopee-anuncio-novo-gerar).
export type CartaoShopee = 'todos' | 'prontos' | 'bloqueados' | 'gerados';
export interface LinhaShopeePrevia { sku: string; bloqueios: string[]; ja_gerado_em: string | null }

/** Prontos = sem bloqueio e ainda não gerados; Já gerados contam à parte (podem ser regerados se marcados). */
export function correspondeCartaoShopee(l: LinhaShopeePrevia, c: CartaoShopee | string): boolean {
  if (c === 'prontos') return !l.bloqueios.length && !l.ja_gerado_em;
  if (c === 'bloqueados') return l.bloqueios.length > 0;
  if (c === 'gerados') return !!l.ja_gerado_em;
  return true;
}
/** Só linhas sem bloqueio podem ser marcadas; marcação fora da prévia atual não segue para o gerador. */
export const selecionaveisShopee = <T extends LinhaShopeePrevia>(linhas: T[]) => linhas.filter(l => !l.bloqueios.length);
export function itensGeracaoShopee<T extends LinhaShopeePrevia>(linhas: T[], marcados: Set<string>): { sku: string }[] {
  return selecionaveisShopee(linhas).filter(l => marcados.has(l.sku)).map(l => ({ sku: l.sku }));
}
