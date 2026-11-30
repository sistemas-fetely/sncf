/** A conciliação liquida o título mesmo quando a data de baixa não foi preenchida. */
export function tituloComissaoPago(status: unknown): boolean {
  return status === "conciliado" || status === "pago";
}

export function extratoComissaoPago(extrato?: { cpr_status?: unknown; etapa?: unknown; pago?: unknown; pago_em?: unknown } | null): boolean {
  return !!extrato && (tituloComissaoPago(extrato.cpr_status) || extrato.etapa === "6_pago" || extrato.pago === true || !!extrato.pago_em);
}