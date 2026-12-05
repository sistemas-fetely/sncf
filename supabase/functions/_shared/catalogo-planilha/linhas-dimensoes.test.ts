import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { linhasDimensoes } from './linhas-dimensoes.ts';

Deno.test('faixa declarada gigante: lê só as linhas com valor e só as colunas de dimensão, incluindo cor nova', () => {
  const ws: Record<string, unknown> = { '!ref': 'A1:AX1047264',
    A3: { v: 'cod_cadastro' }, B3: { v: 'nome' }, C3: { v: 'cor' }, D3: { v: 'cor_nome' }, AX3: { v: 'grupo' },
    A5: { v: '01878' }, B5: { v: 'ignorado' }, C5: { v: 'Dourado' }, D5: { v: 'Metalic Gold' },
    A6: { v: '01879' }, AX6: { v: 'Velas' }, C900000: { v: '' }, AX1047264: { v: null } };
  const t0 = performance.now();
  const r = linhasDimensoes(ws);
  assertEquals(r, [
    { cod: '01878', campos: { cor: 'Dourado', cor_nome: 'Metalic Gold' } },
    { cod: '01879', campos: { grupo: 'Velas' } },
  ]);
  assertEquals(performance.now() - t0 < 200, true);
});
