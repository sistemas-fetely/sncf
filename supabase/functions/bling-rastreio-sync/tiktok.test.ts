import { assertEquals } from 'jsr:@std/assert@1';
import { filtrarPedidosRastreio } from '../_shared/pedido-tiktok.ts';

Deno.test('TikTok é retirado das fontes de etiqueta; B2C comum ainda consulta Bling', () => {
  const porPedido = new Map([['tiktok', ['bling-1']], ['tag', ['bling-2']], ['comum', ['bling-3']]]);
  const espelhos = [
    { pedido_id: 'tiktok', payment_method_raw: 'tiktok_shop' },
    { pedido_id: 'tag', tags: 'TikTokOrderID:42' },
    { pedido_id: 'comum', payment_method_raw: 'Mercado Pago Pix' },
  ];
  const motivos: string[] = [];
  filtrarPedidosRastreio(espelhos, (p, motivo) => {
    porPedido.delete(p.pedido_id);
    motivos.push(motivo);
  });
  assertEquals([...porPedido], [['comum', ['bling-3']]]);
  assertEquals(motivos, ['pedido TikTok: o rastreio é do TikTok', 'pedido TikTok: o rastreio é do TikTok']);
});

Deno.test('trava TikTok precede cliente Bling e cobre todas as fontes por pedido', async () => {
  const fonte = await Deno.readTextFile(new URL('./index.ts', import.meta.url));
  const trava = fonte.indexOf('filtrarPedidosRastreio(espelhos');
  assertEquals(trava > fonte.indexOf('for (const pedidoId of nfTransferenciaPorPedido.keys())'), true);
  assertEquals(trava < fonte.indexOf('const bling = makeBlingClient'), true);
  assertEquals(fonte.includes('id && porPedido.delete(id)'), true);
});
