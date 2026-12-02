// REENVIO-B2C (01/12/2026): regras puras do rastreio do reenvio na Shopify.
// Pedido Shopify de devolucao com desfecho='reenvio' e reenvio_status='concluido'
// entra na correcao de rastreio Correios mesmo fora da janela de 30 dias dos
// fulfillados, limitado so pela janela da Admin API (60 dias de created_at_shopify).

export const JANELA_ADMIN_API_DIAS = 60;
export const JANELA_FULFILLADOS_DIAS = 30;
const DIA_MS = 86_400_000;

export type DecisaoJanela = "entra" | "fora_janela_api" | "fora";

/** Pedido ja fulfillado: entra na correcao de rastreio? Data ilegivel = fora. */
export function decidirJanelaFulfillado(
  createdAtShopify: string | null | undefined,
  ehReenvio: boolean,
  agoraMs: number,
): DecisaoJanela {
  const t = Date.parse(String(createdAtShopify ?? ""));
  if (!Number.isFinite(t)) return ehReenvio ? "fora_janela_api" : "fora";
  const idade = agoraMs - t;
  if (ehReenvio) return idade <= JANELA_ADMIN_API_DIAS * DIA_MS ? "entra" : "fora_janela_api";
  return idade <= JANELA_FULFILLADOS_DIAS * DIA_MS ? "entra" : "fora";
}

/**
 * Rastreio vigente: em pedido reenviado so conta o rastreio registrado DEPOIS de
 * devolucao.reenvio_em; o codigo do envio original deixa de ser vigente.
 */
export function rastreioVigente(
  r: { pedido_id: string; criado_em: string | null },
  reenvioDesde: Map<string, string>,
): boolean {
  const desde = reenvioDesde.get(String(r.pedido_id));
  if (!desde) return true;
  const c = Date.parse(String(r.criado_em ?? ""));
  return Number.isFinite(c) && c > Date.parse(desde);
}

/** Ponte pedido -> Shopify do reenvio: devolucao.shopify_pedido_id, senao a NF original. */
export function shopifyDoReenvio(
  shopifyPedidoId: string | null | undefined,
  lojaNfOriginal: string | null | undefined,
): string | null {
  const a = String(shopifyPedidoId ?? "").trim();
  if (a) return a;
  const b = String(lojaNfOriginal ?? "").trim();
  return b || null;
}

export const AVISO_FORA_JANELA = "Atualize o rastreio manualmente na Shopify";
