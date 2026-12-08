import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { BlingHttpError } from '../_shared/bling/bling-client.ts';
import { clienteComLimite, ESPERAS_429_MS, eLimiteBling } from './limite.ts';

const e429 = () => new BlingHttpError('Bling 429', 429, '{"error":{"type":"TOO_MANY_REQUESTS"}}');

Deno.test('PUT repete com espera crescente em 429 e termina', async () => {
  let n = 0; const esperas: number[] = []; let t = 0;
  const c = clienteComLimite({ get: async () => null, put: async () => { if (++n < 3) throw e429(); return { ok: 1 }; } }, async (ms) => { esperas.push(ms); t += ms; }, () => t);
  assertEquals(await c.put('/produtos/1', {}), { ok: 1 });
  assertEquals(n, 3);
  assertEquals(esperas.filter((ms) => ms >= 1000), [1000, 2000]);
});

Deno.test('erro que não é 429 não repete', async () => {
  let n = 0; let t = 0;
  const c = clienteComLimite({ get: async () => null, put: async () => { n++; throw new BlingHttpError('Bling 400', 400, 'x'); } }, async (ms) => { t += ms; }, () => t);
  await assertRejects(() => c.put('/p', {}));
  assertEquals(n, 1);
});

Deno.test('429 persistente desiste após as esperas', async () => {
  let n = 0; let t = 0;
  const c = clienteComLimite({ get: async () => { n++; throw e429(); }, put: async () => null }, async (ms) => { t += ms; }, () => t);
  await assertRejects(() => c.get('/p'));
  assertEquals(n, ESPERAS_429_MS.length + 1);
  assertEquals(eLimiteBling(e429()), true);
});

Deno.test('ritmo: chamadas seguidas ficam a >= 400 ms', async () => {
  let t = 0; const marcas: number[] = [];
  const c = clienteComLimite({ get: async () => { marcas.push(t); return null; }, put: async () => null }, async (ms) => { t += ms; }, () => t);
  await c.get('/a'); await c.get('/b'); await c.get('/c');
  assertEquals(marcas[1] - marcas[0] >= 400 && marcas[2] - marcas[1] >= 400, true);
});
