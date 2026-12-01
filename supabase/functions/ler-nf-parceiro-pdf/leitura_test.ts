import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { lerJsonNota, PedidoPdf, validarPdf } from './leitura.ts';
const nota = { numero: '026669', serie: '1', data_emissao: '2026-11-30', chave_acesso: null, cnpj_emitente: '12.345.678/0001-90', natureza_operacao: 'Devolução', cfop: '6918', valor_total: 19.08,
  itens: [{ codigo: '065119', ean: '0631911280764', descricao: 'Jogo americano', quantidade: 1, valor_unitario: 19.08, valor_total: 19.08 }] };
Deno.test('PDF preserva zeros do número, código e EAN e normaliza apenas CNPJ', () => {
  const r = lerJsonNota(JSON.stringify(nota));
  assertEquals(r.numero, '026669'); assertEquals(r.itens[0].codigo, '065119'); assertEquals(r.itens[0].ean, '0631911280764'); assertEquals(r.cnpj_emitente, '12345678000190');
});
Deno.test('chave impressa exige exatamente 44 dígitos, nunca inventa chave ausente', () => {
  assertEquals(lerJsonNota(JSON.stringify(nota)).chave_acesso, null);
  assertThrows(() => lerJsonNota(JSON.stringify({ ...nota, chave_acesso: '123' })));
});
Deno.test('EAN ausente é nulo; EAN inválido recusa leitura sem descartar item', () => {
  assertEquals(lerJsonNota(JSON.stringify({ ...nota, itens: [{ ...nota.itens[0], ean: null }] })).itens[0].ean, null);
  assertThrows(() => lerJsonNota(JSON.stringify({ ...nota, itens: [{ ...nota.itens[0], ean: '012' }] })));
});
Deno.test('NF sem emitente ou sem itens recusa antes de qualquer gravação', () => {
  assertThrows(() => lerJsonNota(JSON.stringify({ ...nota, cnpj_emitente: '' })));
  assertThrows(() => lerJsonNota(JSON.stringify({ ...nota, itens: [] })));
});
Deno.test('arquivo deve ser PDF e requisição exige parceiro UUID', () => {
  assertEquals(validarPdf(btoa('%PDF-1.7\n')), '%PDF-1.7\n');
  assertThrows(() => validarPdf(btoa('not PDF')));
  assertEquals(PedidoPdf.safeParse({ parceiro_id: 'errado', arquivo_base64: btoa('%PDF-1.7'), mime_type: 'application/pdf', nome_arquivo: 'nf.pdf' }).success, false);
});