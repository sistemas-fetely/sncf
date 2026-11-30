import { assert, assertEquals } from 'jsr:@std/assert@1';
import { reservasPermitidas, selecionarFotos, skusEmAgrupamentoMultiplo, skusEmPaiCompartilhado, type MidiaCompartilhada } from './fotos.ts';
import { montarLinhas, type Midia, type Produto } from './regras.ts';
import type { AbaModelo } from './modelo.ts';

const foto = (vinculo = 'produto', url = 'https://img.teste/produto.jpg'): Midia => ({ tipo: 'foto', vinculo, url_fonte: url, principal: false, ordem: 1, largura_px: 800, ativo: true, canais: ['ml'] });
const produto = (cod = '02046', colecao = 'Fairytale', cor = 'Verde Agua'): Produto => ({
  sku: cod, cod_cadastro: cod, grupo: 'Bandeja', tipo: 'Retangular', categoria_path: 'Bandejas',
  nome_comercial: `Bandeja Retangular ${colecao}, 30 cm (4un.)`, colecao, linha: 'Célébrée', cor, cor_nome: cor,
  qtd_kit: 4, tamanho_numero: '30 cm', largura_cm: 30, altura_cm: 2, profundidade_cm: 20, peso_g: 60,
  valores: {}, canais: { classico: 10 }, preco_manual: null, midias: [foto()], medida_ref: null,
});
function resolver(ps: Produto[], outros: Produto[] = [], agrupados = new Set<string>(), extras: MidiaCompartilhada[] = []) {
  const pares = [...ps, ...outros];
  const midias = [...pares.flatMap(p => p.midias.map(m => ({ ...m, cod_cadastro: p.cod_cadastro }))), ...extras];
  const ok = reservasPermitidas(ps, pares, midias, agrupados);
  return ps.map(p => ({ ...p, foto_produto_permitida: ok.has(p.sku) }));
}

Deno.test('foto: 02046 Fairytale e bandejas Butterfly B&W / Halloween / Fungi Royale usam produto sem bloquear', () => {
  const ps = [produto(), produto('01523', 'Butterfly-B&W', 'Preto e Branco'), produto('02028', 'Esprit d’Halloween', 'Laranja Claro'), produto('01524', 'Fungi Royale', 'Bordô e Branco')].map(p => ({ ...p, midias: [foto('produto', `https://img.teste/${p.cod_cadastro}.jpg`)] }));
  const aba = { nome: 'Bandejas', categoria: 'Bandejas', colunas: [{ col: 'A', cabecalho: 'Fotos', obrigatoria: true }] } as AbaModelo;
  for (const p of resolver(ps)) {
    assertEquals(selecionarFotos(p), { urls: [`https://img.teste/${p.cod_cadastro}.jpg`], origem: 'produto' });
    const [l] = montarLinhas(p, aba, [{ categoria_path: '*', coluna: 'Fotos', fonte: 'regra', valor: 'fotos', ordem: 1 }], [{ slug: 'classico', texto: 'Clássico' }]);
    assertEquals(l.bloqueios, []);
    assertEquals(l.valores.get('A'), `https://img.teste/${p.cod_cadastro}.jpg`);
  }
});

Deno.test('foto: variante tem prioridade e nunca é complementada pelo produto', () => {
  const p = { ...produto(), foto_produto_permitida: true, midias: [foto(), foto('variante', 'https://img.teste/variante.jpg')] };
  assertEquals(selecionarFotos(p), { urls: ['https://img.teste/variante.jpg'], origem: 'variante' });
});

Deno.test('foto: vela multicor com fotos compartilhadas do pai continua bloqueada', () => {
  const azul = { ...produto('01010', 'Frost Glow', 'Azul'), grupo: 'Vela', tamanho_numero: '5 cm', nome_comercial_ml: 'Meli azul' };
  const verde = { ...azul, sku: '01020', cod_cadastro: '01020', cor: 'Verde', cor_nome: 'Verde', nome_comercial_ml: 'Meli verde' };
  const [p] = resolver([azul, verde]);
  assertEquals(selecionarFotos(p), { urls: [], origem: null });
  const [l] = montarLinhas(p, { nome: 'Velas', categoria: 'Bandejas', colunas: [] } as unknown as AbaModelo, [], [{ slug: 'classico', texto: 'Clássico' }]);
  assert(l.bloqueios.includes('sem foto da variante'));
});

Deno.test('foto: agrupamento vigente com dois SKUs impede reserva, um SKU permite', () => {
  const p = produto();
  const duplo = skusEmAgrupamentoMultiplo([{ agrupamento_id: 'a', sku: p.sku }, { agrupamento_id: 'a', sku: 'outro' }]);
  assertEquals(selecionarFotos(resolver([p], [], duplo)[0]).origem, null);
  const unico = skusEmAgrupamentoMultiplo([{ agrupamento_id: 'a', sku: p.sku }, { agrupamento_id: 'a', sku: p.sku }]);
  assertEquals(selecionarFotos(resolver([p], [], unico)[0]).origem, 'produto');
});

Deno.test('foto: foto compartilhada com outro ativo bloqueia inclusive mesma cor e fora dos elegíveis', () => {
  const p = produto(), outro = produto('outro', 'Outra coleção', 'Rosa');
  assertEquals(selecionarFotos(resolver([p], [outro])[0]).origem, null);
  assertEquals(selecionarFotos(resolver([p], [{ ...outro, cor: p.cor, cor_nome: p.cor_nome }])[0]).origem, null);
});

Deno.test('foto: Jingle Pop 02170/02171 na mesma família usam suas fotos exclusivas de produto', () => {
  const ps = [produto('02170', 'Jingle Pop'), produto('02171', 'Jingle Pop')].map(p => ({ ...p, grupo: 'Guardanapo', midias: [foto('produto', `https://img.teste/${p.cod_cadastro}.jpg`)] }));
  assertEquals(resolver(ps).map(p => selecionarFotos(p)), [
    { urls: ['https://img.teste/02170.jpg'], origem: 'produto' },
    { urls: ['https://img.teste/02171.jpg'], origem: 'produto' },
  ]);
});

Deno.test('foto: pai Shopify compartilhado impede reserva mesmo com URLs distintas', () => {
  const ps = [produto('01010', 'Frost Glow', 'Azul'), produto('01020', 'Frost Glow', 'Verde')].map(p => ({ ...p, midias: [foto('produto', `https://img.teste/${p.cod_cadastro}.jpg`)] }));
  const compartilhados = skusEmPaiCompartilhado([{ shopify_id: '1', variants: ps.map(p => ({ sku: p.sku })) }], ps, []);
  assertEquals(resolver(ps, [], compartilhados).map(p => selecionarFotos(p).origem), [null, null]);
  assertEquals(skusEmPaiCompartilhado([{ shopify_id: '1', variants: [{ sku: '01010' }, { sku: 'inativo' }] }], [ps[0]], []).size, 0);
});

Deno.test('foto: associação de mídia ao mesmo pai também protege quando espelho não tem variantes', () => {
  const ps = [produto('a'), produto('b')];
  const midias = ps.map(p => ({ ...foto('produto', `https://img.teste/${p.sku}.jpg`), cod_cadastro: p.cod_cadastro, shopify_product_id: 'gid://shopify/Product/1' }));
  assertEquals([...skusEmPaiCompartilhado([{ shopify_id: '1', variants: [] }], ps, midias)].sort(), ['a', 'b']);
});

Deno.test('foto: mesma mídia vinculada como variante em outro ativo não é exclusiva', () => {
  const p = produto(), outro = { ...produto('outro'), midias: [foto('variante')] };
  assertEquals(selecionarFotos(resolver([p], [outro])[0]).origem, null);
});

Deno.test('foto: compartilhamento por hash/original também bloqueia URLs de fonte diferentes', () => {
  const p = produto(), outro = { ...produto('outro', 'Outra', 'Rosa'), midias: [] };
  const extras = [{ ...foto('produto', 'https://img.teste/outra.jpg'), cod_cadastro: 'outro', hash_sha256: 'mesma' }, { ...foto(), cod_cadastro: p.cod_cadastro, hash_sha256: 'mesma' }];
  assertEquals(selecionarFotos(resolver([p], [outro], new Set(), extras)[0]).origem, null);
  const porOriginal = extras.map(m => ({ ...m, hash_sha256: null, url_original: 'https://img.teste/original.jpg' }));
  assertEquals(selecionarFotos(resolver([p], [outro], new Set(), porOriginal)[0]).origem, null);
});

Deno.test('foto: reserva respeita imagem, canal ML, 500px, limite 10 e capa primeiro', () => {
  const midias = Array.from({ length: 12 }, (_, i) => ({ ...foto('produto', `https://img.teste/p${i}.jpg`), ordem: i, principal: i === 11 }));
  const p = { ...produto(), foto_produto_permitida: true, midias: [...midias, { ...foto('produto', 'https://img.teste/pequena.jpg'), largura_px: 499 }, { ...foto('produto', 'https://img.teste/outro.jpg'), canais: ['shopify'] }, { ...foto('produto', 'https://img.teste/video.jpg'), tipo: 'video' }] };
  const r = selecionarFotos(p);
  assertEquals(r.origem, 'produto'); assertEquals(r.urls.length, 10); assertEquals(r.urls[0], 'https://img.teste/p11.jpg');
  assert(!r.urls.some(u => /pequena|outro|video/.test(u)));
  assertEquals(selecionarFotos({ midias: [{ ...foto(), canais: null, largura_px: 500 }], foto_produto_permitida: true }).origem, 'produto');
});