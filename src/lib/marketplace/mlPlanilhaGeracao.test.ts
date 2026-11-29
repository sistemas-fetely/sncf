import { describe, expect, it } from 'vitest';
import { estadoAlvo, planilhaAntiga, precoDifere, resumoGeracao } from './mlPlanilhaGeracao';

describe('gerador da planilha do ML', () => {
  const agora = new Date('2026-11-29T12:00:00Z').getTime();
  it('leitura com mais de 3 dias é antiga', () => {
    expect(planilhaAntiga('2026-11-26T13:00:00Z', agora)).toBe(false);
    expect(planilhaAntiga('2026-11-26T11:00:00Z', agora)).toBe(true);
    expect(planilhaAntiga(null, agora)).toBe(true);
  });
  it('sem preço ML definido não é diferença', () => {
    expect(precoDifere(9.9, null)).toBe(false);
    expect(precoDifere(9.9, 9.9)).toBe(false);
    expect(precoDifere(9.9, 12.9)).toBe(true);
  });
  it('pausar e reativar invertem Ativo/Inativo', () => {
    expect(estadoAlvo('Ativo')).toBe('Inativo');
    expect(estadoAlvo('Inativo')).toBe('Ativo');
    expect(estadoAlvo('Em revisão')).toBeNull();
  });
  it('resumo conta pedidas, confirmadas e não confirmadas', () => {
    expect(resumoGeracao([{ status: 'confirmada' }, { status: 'nao_confirmada' }, { status: 'pedida' }])).toEqual({ pedidas: 3, confirmadas: 1, nao_confirmadas: 1 });
  });
});
