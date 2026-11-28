// Navegação exclusiva por sistema (28/11/2026); os nomes continuam vindo da dimensão.
export const chaveSistema = (slug: string) => slug === 'Mercado Livre' ? 'ml' : slug.toLocaleLowerCase('pt-BR');
export function resolverSistemaConciliacao(valor: string | null, cards: { onde: string; n: number }[], legado?: string | null) {
  const explicito = cards.find(c => chaveSistema(c.onde) === valor);
  if (explicito) return explicito.onde;
  const antigo = cards.find(c => c.onde === legado);
  return antigo?.onde ?? cards.find(c => c.n > 0)?.onde ?? cards.find(c => chaveSistema(c.onde) === 'bling')?.onde ?? 'Bling';
}