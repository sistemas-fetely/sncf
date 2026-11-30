import { assertEquals } from 'jsr:@std/assert@1';
import { variacoesPorFamilia } from './variacoes.ts';
import { familiasPorTitulo } from './familias.ts';
import { montarLinhas, type Produto } from './regras.ts';
import type { AbaModelo } from './modelo.ts';

const linha = (sku: string, cor_nome: string | null, estampa: string | null, cor_ajustada: string | null) => ({ sku, aba: 'Categoria', categoria_path: 'Categoria', titulo: 'Título comum', cor_nome, estampa, cor_ajustada });
const valores = (ls: ReturnType<typeof linha>[]) => [...variacoesPorFamilia(ls).values()];

Deno.test('variação: Frost Glow preserva cor_nome como primeira fonte', () => {
  assertEquals(valores([linha('01010', 'Plain Blue', 'Azul', 'Azul'), linha('01020', 'Plain Green', 'Verde', 'Verde')]), [{ valor: 'Plain Blue', fonte: 'cor_nome' }, { valor: 'Plain Green', fonte: 'cor_nome' }]);
});
Deno.test('variação: Jingle Pop 02170/02171 usa estampa para todos, sem misturar com cor_nome', () => {
  assertEquals(valores([linha('02170', 'Jingle Pop', 'Listras e Estrela', 'Colorido'), linha('02171', 'Jingle Pop', 'Disco', 'Colorido')]), [{ valor: 'Listras e Estrela', fonte: 'estampa' }, { valor: 'Disco', fonte: 'estampa' }]);
});
Deno.test('variação: Signature usa cor quando cor_nome e estampa repetem', () => {
  assertEquals(valores([linha('01482', 'Signature', 'Signature', 'Vermelho'), linha('01483', 'Signature', 'Signature', 'Verde Claro')]), [{ valor: 'Vermelho', fonte: 'cor' }, { valor: 'Verde Claro', fonte: 'cor' }]);
});
Deno.test('variação: bowls Mosaïque usam cor ajustada Bordô/Mostarda', () => {
  assertEquals(valores([linha('a', 'Mosaïque', null, 'Bordô'), linha('b', 'Mosaïque', null, 'Mostarda')]), [{ valor: 'Bordô', fonte: 'cor' }, { valor: 'Mostarda', fonte: 'cor' }]);
});
Deno.test('variação: cor + estampa é a quarta fonte quando só a combinação diferencia', () => {
  const ls = [linha('a', 'Coleção', 'Listras', 'Azul'), linha('b', 'Coleção', 'Listras', 'Verde'), linha('c', 'Coleção', 'Bolinhas', 'Azul')];
  assertEquals(valores(ls), [{ valor: 'Azul Listras', fonte: 'cor_estampa' }, { valor: 'Verde Listras', fonte: 'cor_estampa' }, { valor: 'Azul Bolinhas', fonte: 'cor_estampa' }]);
  const r = variacoesPorFamilia(ls);
  const selecionadas = ls.filter(l => l.sku !== 'c').map(l => r.get(l.sku));
  assertEquals(selecionadas.map(v => v?.fonte), ['cor_estampa', 'cor_estampa']);
});
Deno.test('variação: valores vazios ou equivalentes sem acento/caixa não diferenciam', () => {
  assertEquals(valores([linha('a', 'RÓSE', '', 'Vermelho'), linha('b', ' rose ', 'Listras', 'Verde')]).map(r => r.fonte), ['cor', 'cor']);
});
Deno.test('variação: nenhuma fonte diferencia mantém bloqueio, sem inventar identificador', () => {
  const ls = [linha('a', 'Coleção', 'Listras', 'Azul'), linha('b', 'Coleção', 'Listras', 'Azul')];
  const r = variacoesPorFamilia(ls);
  const f = familiasPorTitulo(ls.map(l => ({ ...l, cor_variacao: r.get(l.sku)?.valor ?? null, precos: {} })))[0];
  assertEquals(f.bloqueios, ['cores com o mesmo valor em Varia por: Coleção']);
});
Deno.test('variação: família simples e agrupar desligado mantêm cor_nome mesmo vazio', () => {
  assertEquals(valores([linha('a', null, 'Listras', 'Azul')]), [{ valor: null, fonte: 'cor_nome' }]);
  assertEquals([...variacoesPorFamilia([linha('a', 'Jingle Pop', 'Disco', 'Azul'), linha('b', 'Jingle Pop', 'Listras', 'Verde')], false).values()].map(r => r.valor), ['Jingle Pop', 'Jingle Pop']);
});
Deno.test('variação: planilha sobrescreve só a coluna mapeada Varia por, nunca o atributo Cor', () => {
  const p = { sku: '02170', nome_comercial: 'Guardanapo Jingle Pop', categoria_path: 'Categoria', valores: { 'Cor': 'Colorido', 'Varia por: Nome comercial da cor': 'Jingle Pop' }, midias: [], canais: {}, medida_ref: null } as unknown as Produto;
  const aba = { nome: 'Categoria', categoria: 'Categoria', colunas: [{ col: 'A', cabecalho: 'Cor', obrigatoria: false }, { col: 'B', cabecalho: 'Varia por: Nome comercial da cor', obrigatoria: false }, { col: 'C', cabecalho: 'Outra coluna sem mapa', obrigatoria: false }] } as AbaModelo;
  const [l] = montarLinhas(p, aba, [{ categoria_path: '*', coluna: 'Cor', fonte: 'campo', valor: 'cor_nome', ordem: 1 }, { categoria_path: '*', coluna: 'Varia por: Nome comercial da cor', fonte: 'campo', valor: 'cor_nome', ordem: 2 }], [{ slug: 'classico', texto: 'Clássico' }], { variacao: 'Listras e Estrela' });
  assertEquals(l.valores.get('A'), 'Colorido'); assertEquals(l.valores.get('B'), 'Listras e Estrela'); assertEquals(l.valores.get('C'), undefined);
});