import { assert, assertEquals } from 'jsr:@std/assert@1';
import { documentosAbertosBling } from './documentos.ts';

Deno.test('pedido aberto no Bling prende só o card apontado e não faz escritas', async () => {
  const chamadas: string[] = [];
  const client = {
    get: async (path: string) => {
      chamadas.push(path);
      if (path.startsWith('/pedidos/vendas?')) return { data: [{ id: 123 }] };
      if (path === '/pedidos/vendas/123') return { data: { id: 123, numero: 45, situacao: { id: 6 }, itens: [{ codigo: 'SKU/1', produto: { id: 20 } }] } };
      if (path.startsWith('/nfe?')) return { data: [] };
      throw new Error(path);
    },
  };
  const r = await documentosAbertosBling(client, [{ bling_id: '20', codigo: 'SKU/1', nome: null }], [{ bling_situacao_id: 6, nome: 'Em aberto' }]);
  assertEquals(r.get('20'), [{ origem: 'Bling', tipo: 'Pedido', rotulo: '45 (Em aberto)' }]);
  assertEquals(r.has('10'), false);
  assert(chamadas.every((p) => !p.startsWith('PUT') && !p.startsWith('DELETE')));
});

Deno.test('NF pendente no Bling informa número e situação', async () => {
  const client = {
    get: async (path: string) => {
      if (path.startsWith('/pedidos/vendas?')) return { data: [] };
      if (path.startsWith('/nfe?') && path.includes('situacao=1&')) return { data: [{ id: 99 }] };
      if (path === '/nfe/99') return { data: { id: 99, numero: 14, itens: [{ codigo: 'SKU/1' }] } };
      if (path.startsWith('/nfe?')) return { data: [] };
      throw new Error(path);
    },
  };
  const r = await documentosAbertosBling(client, [{ bling_id: '20', codigo: 'SKU/1', nome: null }], [{ bling_situacao_id: 6, nome: 'Em aberto' }]);
  assertEquals(r.get('20'), [{ origem: 'Bling', tipo: 'NF', rotulo: '14 (pendente)' }]);
});

Deno.test('a edge não consulta pedidos/NFs do SNCF como trava', async () => {
  const fonte = await Deno.readTextFile(new URL('./index.ts', import.meta.url));
  if (/from\('(pedido_itens|nfs_emitidas|pedidos)'\)/.test(fonte)) throw new Error('Trava por pedido/NF do SNCF voltou');
});
