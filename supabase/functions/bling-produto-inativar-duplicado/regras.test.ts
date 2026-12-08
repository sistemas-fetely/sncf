import { assert, assertEquals } from 'jsr:@std/assert@1';
import { avaliarDuplicado, documentoApontaParaCard, planejarProduto, type CardPlano } from './regras.ts';

const produto = { cod_cadastro: '01853', sku: 'PRATO/01853', codigo_externo: '01853', nome_comercial: 'Prato' };
const oficial = { bling_id: '10', codigo: '01853', nome: 'Oficial', ativo: true };
const duplicado = { bling_id: '20', codigo: 'PRATO/01853', nome: 'Duplicado', ativo: true };

Deno.test('canônico fica fora dos alvos e o duplicado é planejado', () => {
  const plano = planejarProduto(produto, [oficial, duplicado], '10');
  assertEquals(plano.oficial?.bling_id, '10');
  assertEquals(plano.duplicados.map((c) => c.bling_id), ['20']);
  assertEquals(plano.duplicados[0].protegido, false);
});

Deno.test('canônico e código externo nunca entram como alvo, mesmo com outro oficial', () => {
  const outro = { bling_id: '30', codigo: 'OUTRO', nome: 'Canônico', ativo: true };
  const plano = planejarProduto(produto, [oficial, duplicado, outro], '30');
  assertEquals(plano.oficial?.bling_id, '30');
  assert(plano.duplicados.every((c) => c.bling_id !== '30'));
  const externo = plano.duplicados.find((c) => c.bling_id === '10');
  assertEquals(externo?.protegido, true);
  assert(externo?.motivos[0].includes('código externo'));
});

Deno.test('sem oficial ativo não escolhe arbitrariamente um card para inativar', () => {
  const plano = planejarProduto(produto, [duplicado], null);
  assertEquals(plano.oficial, null);
  assertEquals(plano.duplicados[0].protegido, true);
});

const liberado: CardPlano = { ...duplicado, protegido: false, motivos: [] };
Deno.test('saldo zero e nenhum documento liberam; saldo diferente de zero bloqueia', () => {
  assertEquals(avaliarDuplicado(liberado, { situacao: 'A', estoque: { saldoVirtualTotal: 0 } }, []).pode, true);
  const r = avaliarDuplicado(liberado, { situacao: 'A', estoque: { saldoVirtualTotal: 2 } }, []);
  assertEquals(r.pode, false);
  assert(r.motivos.some((m) => m.includes('Saldo no Bling: 2')));
});

Deno.test('pedido ou NF aberto no Bling apontando para o duplicado bloqueia e informa o documento', () => {
  const documentos = [
    { origem: 'Bling' as const, tipo: 'NF' as const, rotulo: '001050 (rejeitada)' },
    { origem: 'Bling' as const, tipo: 'Pedido' as const, rotulo: '4521 (Em aberto)' },
  ];
  const r = avaliarDuplicado(liberado, { situacao: 'A', estoque: { saldoVirtualTotal: 0 } }, documentos);
  assertEquals(r.pode, false);
  assert(r.motivos.some((m) => m.includes('NF Bling 001050 (rejeitada)')));
  assert(r.motivos.some((m) => m.includes('4521')));
});

Deno.test('pedidos abertos no SNCF sem documento no Bling apontando para o duplicado → liberado', () => {
  // O SNCF não é consultado: só a lista de documentos do Bling entra na avaliação.
  const r = avaliarDuplicado(liberado, { situacao: 'A', estoque: { saldoVirtualTotal: 0 } }, []);
  assertEquals(r.pode, true);
  assertEquals(r.motivos.length, 0);
});

Deno.test('documento casa pelo id do card ou pelo código exato', () => {
  assert(documentoApontaParaCard({ itens: [{ produto: { id: 20 }, codigo: 'OUTRO' }] }, duplicado));
  assert(documentoApontaParaCard({ itens: [{ produto: { id: 99 }, codigo: 'prato/01853' }] }, duplicado));
  assertEquals(documentoApontaParaCard({ itens: [{ produto: { id: 99 }, codigo: '01853' }] }, duplicado), false);
});

Deno.test('saldo ausente não vira zero, situação desconhecida bloqueia e card já inativo não recebe nova escrita', () => {
  assertEquals(avaliarDuplicado(liberado, { situacao: 'A', estoque: {} }, []).pode, false);
  assertEquals(avaliarDuplicado(liberado, { estoque: { saldoVirtualTotal: 0 } }, []).pode, false);
  const r = avaliarDuplicado(liberado, { situacao: 'I', estoque: { saldoVirtualTotal: 0 } }, []);
  assertEquals(r.ja_inativo, true);
  assertEquals(r.pode, false);
});
