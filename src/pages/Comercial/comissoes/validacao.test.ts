import { describe, it, expect } from 'vitest';
import { aprovarLoteValidacao, erroAjusteValidacao, valorValidacao } from './validacao';

describe('ajuste comercial', () => {
  it('aceita vírgula e zero sem converter vazio para zero', () => {
    expect(valorValidacao('123,45')).toBe(123.45);
    expect(valorValidacao('0')).toBe(0);
    expect(valorValidacao('12.50')).toBe(12.5);
    expect(valorValidacao('')).toBeNull();
    expect(valorValidacao('-1')).toBeNull();
    expect(valorValidacao('abc')).toBeNull();
  });
  it('exige valor não negativo e motivo com no mínimo 10 caracteres', () => {
    expect(erroAjusteValidacao('0', '1234567890')).toBeNull();
    expect(erroAjusteValidacao('10,50', ' 123456789 ')).not.toBeNull();
    expect(erroAjusteValidacao('-1', '1234567890')).not.toBeNull();
  });
  it('aprova em sequência e continua após erro sem contar falha como sucesso', async () => {
    const chamadas: string[] = [];
    const resultado = await aprovarLoteValidacao(['1', '2', '3'], async id => {
      chamadas.push(id);
      if (id === '2') throw new Error('Comissão já decidida');
    });
    expect(chamadas).toEqual(['1', '2', '3']);
    expect(resultado.aprovadas).toBe(2);
    expect(resultado.erros.map(e => e.linha)).toEqual(['2']);
  });
});
