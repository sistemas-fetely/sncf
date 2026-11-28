import { describe, expect, it } from 'vitest';
import { chaveSistema, resolverSistemaConciliacao } from './sistemaConciliacao';
const cards = [{ onde: 'Bling', n: 0 }, { onde: 'XPM', n: 0 }, { onde: 'Shopify', n: 181 }, { onde: 'Mercado Livre', n: 2 }];
describe('sistema exclusivo da conciliação', () => {
  it('inicia no primeiro com divergências', () => expect(resolverSistemaConciliacao(null, cards)).toBe('Shopify'));
  it('inicia no Bling quando todos estão zerados', () => expect(resolverSistemaConciliacao(null, cards.map(c => ({ ...c, n: 0 })))).toBe('Bling'));
  it('permite selecionar explicitamente um card zerado', () => expect(resolverSistemaConciliacao('bling', cards)).toBe('Bling'));
  it('restaura os quatro sistemas pela URL', () => {
    for (const c of cards) expect(resolverSistemaConciliacao(chaveSistema(c.onde), cards)).toBe(c.onde);
    expect(chaveSistema('Mercado Livre')).toBe('ml');
  });
  it('preserva links antigos sem vencer uma escolha explícita', () => {
    expect(resolverSistemaConciliacao(null, cards, 'XPM')).toBe('XPM');
    expect(resolverSistemaConciliacao('bling', cards, 'XPM')).toBe('Bling');
  });
});