/** Link PIX usa a primeira transação da charge paga, mesmo com enums numéricos 8.
 * Não modifica a seleção de transação aprovada usada pelo cartão. */
export function provaPixLink(charges: { chargeStatus?: unknown; status?: unknown; nsu?: unknown; transactions?: { endToEndId?: unknown; transactionId?: unknown }[] }[]): string | null {
  const charge = charges.find((c) => Number(c.chargeStatus ?? c.status) === 1);
  const tx = charge?.transactions?.[0];
  const ref = [tx?.endToEndId, tx?.transactionId, charge?.nsu].find((v) => v !== null && v !== undefined && v !== "");
  return ref == null ? null : String(ref);
}
export function alertaPreAutorizacao(linkPix: boolean, temPre: boolean): boolean { return temPre && !linkPix; }
export function estadoAguardandoLink(linkPix: boolean): { erro?: null } { return linkPix ? { erro: null } : {}; }

/** Acordo PIX baixa o título, nunca a provisão do pedido. */
export async function baixarTituloPixLink(
  sb: { rpc: (nome: string, args: Record<string, unknown>) => PromiseLike<{ data: { ok?: boolean; erro?: string } | null; error: { message: string } | null }> },
  link: { titulo_id: string; valor: unknown; gateway_link_id: string },
  paga: { id: string | null; data: string | null }, valorPago: number, ref: string,
) {
  // Comparação em centavos evita que R$0,01 seja recusado por ponto flutuante.
  if (!Number.isFinite(valorPago) || Math.abs(Math.round(valorPago * 100) - Math.round(Number(link.valor) * 100)) > 1) {
    throw new Error(`Valor pago ${valorPago} difere do link ${link.valor} — conferir manualmente.`);
  }
  const { data, error } = await sb.rpc("marcar_titulo_pago", {
    p_titulo_id: link.titulo_id, p_data_pagamento: paga.data,
    p_observacao: `PIX via link Safrapay · link ${link.gateway_link_id} · charge ${paga.id ?? "—"}`,
    p_autorizacao_cartao: ref,
  });
  if (error || data?.ok === false) throw new Error(`PIX pago na Safrapay, mas a baixa do título falhou: ${error?.message ?? data?.erro}`);
}