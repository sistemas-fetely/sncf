import { describe, expect, it } from 'vitest';
import { resumirForaCodigo } from '@/components/acervo/ResumoCardsForaCodigo';
describe('resumirForaCodigo', () => {
  it('conta duplicados e desconhecidos; kit e exceção não entram na data', () => {
    const r = resumirForaCodigo([
      { classe: 'duplicado_sku_interno', nascido_em: '2026-12-04T00:05:00Z' },
      { classe: 'desconhecido', nascido_em: '2026-12-02T00:05:00Z' },
      { classe: 'kit', nascido_em: '2026-12-09T00:00:00Z' },
      { classe: 'nao_catalogo', nascido_em: '2026-12-10T00:00:00Z' },
    ]);
    expect(r).toEqual({ duplicados: 1, desconhecidos: 1, ultimo: '2026-12-04T00:05:00Z' });
  });
});
