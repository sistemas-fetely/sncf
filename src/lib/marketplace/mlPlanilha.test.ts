import { describe, expect, it } from 'vitest';
import { atacadoTexto, envioTexto, soNoMl } from './mlPlanilha';
describe('mlPlanilha', () => {
  it('atacado', () => {
    expect(atacadoTexto([{ qtd: 5, preco: 27 }, { qtd: 10, preco: 25.42 }])).toMatch(/^2 faixas · a partir de R\$\s?25,42$/);
    expect(atacadoTexto([])).toBe('');
  });
  it('envio', () => {
    expect(envioTexto({ mlb: 'x', tipo_anuncio: null, atacado: null, categoria: null, envio_altura_cm: 10, envio_largura_cm: 20, envio_profundidade_cm: 5, envio_peso_kg: 0.3 })).toBe('10×20×5 cm · 0,3 kg');
  });
  it('só no ML', () => expect(soNoMl([{ mlb: 'A' }, { mlb: 'B' }], new Set(['A']))).toEqual([{ mlb: 'B' }]));
});
