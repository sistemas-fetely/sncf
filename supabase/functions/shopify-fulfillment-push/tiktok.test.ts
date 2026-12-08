import { assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { ehPedidoTikTok, filtrarPedidosRastreio, MOTIVO_RASTREIO_TIKTOK } from '../_shared/pedido-tiktok.ts';

Deno.test('TikTok por pagamento ou tag nunca entra no fulfillment; B2C comum permanece', () => {
  const pedidos = [
    { shopify_id: '1951', payment_method_raw: 'tiktok_shop', tags: '' },
    { shopify_id: '1952', payment_method_raw: 'pix', tags: 'VIP, TikTokOrderID:123' },
    { shopify_id: 'normal', payment_method_raw: 'pix', tags: 'VIP' },
  ];
  const pulados: string[] = [];
  const elegiveis = filtrarPedidosRastreio(pedidos, (p, motivo) => {
    assertEquals(motivo, 'pedido TikTok: o rastreio é do TikTok');
    pulados.push(p.shopify_id);
  });
  assertEquals(elegiveis, [pedidos[2]]);
  assertEquals(pulados, ['1951', '1952']);
  assertEquals(MOTIVO_RASTREIO_TIKTOK, 'pedido TikTok: o rastreio é do TikTok');
  assertEquals(ehPedidoTikTok({}), false);
  assertEquals(ehPedidoTikTok({ tags: ['TikTokOrderID:42'] }), true);
});

Deno.test('trava cobre abertos, fulfillados e reenvio antes da montagem dos candidatos', async () => {
  const fonte = await Deno.readTextFile(new URL('./index.ts', import.meta.url));
  for (const lista of ['pedidosLoja', 'pedFul', 'spR']) {
    assertMatch(fonte, new RegExp(`of semTikTok\\(${lista} \\?\\? \\[\\]\\)`));
  }
  assertEquals((fonte.match(/payment_method_raw, tags"/g) ?? []).length, 3);
});
