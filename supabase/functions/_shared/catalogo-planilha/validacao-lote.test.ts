import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { validarFiscaisEmLote, type MudancaFiscal } from './validacao-lote.ts';

const m = (cod: string, campo: string, v: unknown): MudancaFiscal => ({ cod_cadastro: cod, campo, dono: 'operacoes', tipo: 'mudanca', erro: null, _planilha: v });

Deno.test('valida em blocos de até 300 códigos, não por produto', async () => {
  const pend = new Map<string, MudancaFiscal[]>();
  for (let i = 0; i < 701; i++) pend.set(`C${i}`, [m(`C${i}`, 'cest', '1')]);
  const blocos: number[] = []; let verificacoes = 0;
  await validarFiscaisEmLote(pend, async itens => { blocos.push(Object.keys(itens).length); return { data: [], error: null }; }, async () => { verificacoes++; });
  assertEquals(blocos, [300, 300, 101]);
  assertEquals(verificacoes, 2);
});

Deno.test('resultado igual ao por produto: erro com motivos "; ", _planilha removido, ordem preservada', async () => {
  const a = [m('A', 'cest', 'x'), m('A', 'ncm', '123')]; const b = [m('B', 'cest', '1234567')];
  const mudancas: unknown[] = [{ cod_cadastro: 'Z', campo: 'loja', tipo: 'mudanca' }, ...a, ...b];
  let enviado: unknown;
  await validarFiscaisEmLote(new Map([['A', a], ['B', b]]), async itens => { enviado = itens; return { data: [
    { cod_cadastro: 'A', campo: 'cest', motivo: 'm1' }, { cod_cadastro: 'A', campo: 'cest', motivo: 'm2' }], error: null }; });
  assertEquals(enviado, { A: { cest: 'x', ncm: '123' }, B: { cest: '1234567' } });
  assertEquals(mudancas, [
    { cod_cadastro: 'Z', campo: 'loja', tipo: 'mudanca' },
    { cod_cadastro: 'A', campo: 'cest', dono: 'operacoes', tipo: 'erro', erro: 'm1; m2' },
    { cod_cadastro: 'A', campo: 'ncm', dono: 'operacoes', tipo: 'mudanca', erro: null },
    { cod_cadastro: 'B', campo: 'cest', dono: 'operacoes', tipo: 'mudanca', erro: null },
  ]);
});
