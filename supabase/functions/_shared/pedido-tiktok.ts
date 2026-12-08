/** O app TikTok é o único responsável pelo fulfillment/rastreio desses pedidos. */
export function ehPedidoTikTok(pedido: { payment_method_raw?: string | null; tags?: unknown }): boolean {
  return String(pedido.payment_method_raw ?? '').trim().toLowerCase() === 'tiktok_shop'
    || /TikTokOrderID:/i.test(String(pedido.tags ?? ''));
}

export const MOTIVO_RASTREIO_TIKTOK = 'pedido TikTok: o rastreio é do TikTok';

/** Compartilhado pelas duas edges, antes de consultar qualquer API externa. */
export function filtrarPedidosRastreio<T extends { payment_method_raw?: string | null; tags?: unknown }>(
  pedidos: readonly T[], aoPular: (pedido: T, motivo: string) => void,
): T[] {
  return pedidos.filter((pedido) => {
    if (!ehPedidoTikTok(pedido)) return true;
    aoPular(pedido, MOTIVO_RASTREIO_TIKTOK);
    return false;
  });
}
