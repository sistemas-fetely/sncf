import { describe, expect, it } from 'vitest';
import { bloqueiosDaLinha, motivoBloqueioAnuncioNovo } from './mlAnuncioNovo';

const tipos = [{ slug: 'ml_classico', texto: 'Clássico' }, { slug: 'ml_premium', texto: 'Premium' }];
describe('Anunciar em massa — regras da tela', () => {
  it('título acima de 60 bloqueia; 60 libera', () => {
    expect(bloqueiosDaLinha([], 'x'.repeat(61), tipos, { ml_classico: 1, ml_premium: 1 })).toEqual(['título com 61 caracteres (máx. 60)']);
    expect(bloqueiosDaLinha(['título com 70 caracteres (máx. 60)'], 'x'.repeat(60), tipos, { ml_classico: 1, ml_premium: 1 })).toEqual([]);
  });
  it('sem preço só bloqueia o tipo escolhido', () => {
    expect(bloqueiosDaLinha([], 'ok', tipos.slice(0, 1), { ml_classico: 1, ml_premium: null })).toEqual([]);
    expect(bloqueiosDaLinha([], 'ok', tipos, { ml_classico: 1, ml_premium: null })).toEqual(['sem preço Premium']);
  });
  it('mantém os demais bloqueios do servidor', () => {
    expect(bloqueiosDaLinha(['sem foto da variante'], 'ok', [], {})).toEqual(['sem foto da variante']);
  });
  it('modelo usado uma vez não gera de novo', () => {
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: true, marcados: 3, marcadosBloqueados: 0 })).toMatch(/já foi usado/);
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: false, marcados: 0, marcadosBloqueados: 0 })).toBe('Nenhum produto marcado.');
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: false, marcados: 2, marcadosBloqueados: 0 })).toBeNull();
  });
});
