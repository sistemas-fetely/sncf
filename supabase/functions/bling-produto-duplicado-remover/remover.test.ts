import { assertEquals } from 'jsr:@std/assert@1';
import { BlingHttpError } from '../_shared/bling/bling-client.ts';
import { removerAlvo } from './remover.ts';

const alvo = { cod_cadastro: '01588', bling_produto_id: 1, codigo: 'VELBASMED.LM.12/01588' };
function fixture(saldo: unknown = 0, falhaDelete?: Error, falhaPut?: Error) {
  const chamadas: string[] = [];
  const atual = { id: 1, codigo: alvo.codigo, nome: 'Vela', situacao: 'A', estoque: { saldoVirtualTotal: saldo } };
  // deno-lint-ignore no-explicit-any
  let payload: any;
  const deps = {
    client: {
      get: async (path: string) => { chamadas.push(`GET ${path}`); return { data: atual }; },
      delete: async (path: string) => { chamadas.push(`DELETE ${path}`); if (falhaDelete) throw falhaDelete; },
      // deno-lint-ignore no-explicit-any
      put: async (path: string, body: any) => { chamadas.push(`PUT ${path}`); payload = body; if (falhaPut) throw falhaPut; },
    },
    ritmo: () => Promise.resolve(),
    espelhar: async (id: number, resultado: string) => { chamadas.push(`espelho ${id} ${resultado}`); },
  };
  return { atual, chamadas, deps, payload: () => payload };
}
Deno.test('dry_run com saldo zero faz apenas GET, sem DELETE/PUT nem espelho', async () => {
  const f = fixture();
  assertEquals((await removerAlvo(alvo, true, f.deps)).resultado, 'simulado');
  assertEquals(f.chamadas, ['GET /produtos/1']);
});
Deno.test('saldo > 0 é pulado após GET mesmo em modo real', async () => {
  for (const permitirSaldo of [undefined, false]) {
    const f = fixture(3);
    const item = await removerAlvo(alvo, false, f.deps, permitirSaldo);
    assertEquals(item.resultado, 'pulado');
    assertEquals(item.mensagem, 'Saldo virtual total no Bling: 3 (exige zero)');
    assertEquals(f.chamadas, ['GET /produtos/1']);
  }
});
Deno.test('permitir_saldo true tenta DELETE com saldo positivo e registra saldo permitido', async () => {
  const f = fixture(3);
  const item = await removerAlvo(alvo, false, f.deps, true);
  assertEquals(item.resultado, 'excluido');
  assertEquals(item.mensagem, 'saldo no Bling: 3 (permitido)');
  assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1', 'espelho 1 excluido']);
});
Deno.test('permitir_saldo true mantém fallback PUT I após DELETE 4xx', async () => {
  const f = fixture(3, new BlingHttpError('vinculado', 400, 'Produto vinculado'));
  const item = await removerAlvo(alvo, false, f.deps, true);
  assertEquals(item.resultado, 'inativado');
  assertEquals(item.mensagem, 'saldo no Bling: 3 (permitido); DELETE recusado (Bling 400): Produto vinculado');
  assertEquals(f.payload(), { ...f.atual, situacao: 'I' });
  assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1', 'PUT /produtos/1', 'espelho 1 inativado']);
});
Deno.test('permitir_saldo true em dry_run só consulta e registra saldo permitido', async () => {
  const f = fixture(3);
  const item = await removerAlvo(alvo, true, f.deps, true);
  assertEquals(item.resultado, 'simulado');
  assertEquals(item.mensagem, 'saldo no Bling: 3 (permitido)');
  assertEquals(f.chamadas, ['GET /produtos/1']);
});
Deno.test('código alterado no Bling é pulado', async () => {
  const f = fixture(); f.atual.codigo = '01588';
  assertEquals((await removerAlvo(alvo, false, f.deps)).resultado, 'pulado');
  assertEquals(f.chamadas, ['GET /produtos/1']);
});
Deno.test('DELETE bem-sucedido exclui espelho, sem PUT', async () => {
  const f = fixture();
  assertEquals((await removerAlvo(alvo, false, f.deps)).resultado, 'excluido');
  assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1', 'espelho 1 excluido']);
});
Deno.test('DELETE 4xx inativa reenviando o card inteiro e sincroniza espelho', async () => {
  const f = fixture(0, new BlingHttpError('vinculado', 400, 'Produto vinculado'));
  assertEquals((await removerAlvo(alvo, false, f.deps)).resultado, 'inativado');
  assertEquals(f.payload(), { ...f.atual, situacao: 'I' });
  assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1', 'PUT /produtos/1', 'espelho 1 inativado']);
});
Deno.test('DELETE 5xx ou erro de rede não permite PUT nem espelho', async () => {
  for (const erro of [new BlingHttpError('falha', 500, 'Falha'), new Error('rede')]) {
    const f = fixture(0, erro);
    assertEquals((await removerAlvo(alvo, false, f.deps)).resultado, 'erro');
    assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1']);
  }
});
Deno.test('PUT recusado mantém espelho intacto e informa mensagem real', async () => {
  const f = fixture(0, new BlingHttpError('delete', 400, 'Vínculo'), new BlingHttpError('put', 422, 'Campo obrigatório'));
  const item = await removerAlvo(alvo, false, f.deps);
  assertEquals(item.resultado, 'erro');
  assertEquals(item.mensagem, 'Bling 422: Campo obrigatório');
  assertEquals(f.chamadas, ['GET /produtos/1', 'DELETE /produtos/1', 'PUT /produtos/1']);
});
Deno.test('falha no espelho preserva resultado remoto e informa falha', async () => {
  const f = fixture();
  f.deps.espelhar = async () => { throw new Error('cache indisponível'); };
  const item = await removerAlvo(alvo, false, f.deps);
  assertEquals(item.resultado, 'excluido');
  assertEquals(item.mensagem, 'Falha após excluido: cache indisponível');
});