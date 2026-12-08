// Regra pura: quanto a Shopify deixou "pending" no MP e se o MP já aprovou o bastante.
export type TxShopify = { kind?: string; status?: string; gateway?: string | null; amount?: string | number };
export type RefundMp = { status?: string; amount?: number; date_created?: string };

const ehPendenteMp = (t: TxShopify) =>
  t.kind === "refund" && t.status === "pending" && (t.gateway ?? "").startsWith("Mercado Pago");

/** Soma das transações refund pending de gateway Mercado Pago (de todas as devoluções do pedido). */
export function valorPendente(transacoesPorReembolso: TxShopify[][]): number {
  let s = 0;
  for (const txs of transacoesPorReembolso) for (const t of txs ?? []) if (ehPendenteMp(t)) s += Number(t.amount ?? 0);
  return Math.round(s * 100) / 100;
}

export function temPendenteMp(txs: TxShopify[] | null | undefined): boolean {
  return (txs ?? []).some(ehPendenteMp);
}

export type Decisao =
  | { confirma: true; valor: number; aprovadoEm: string | null }
  | { confirma: false; motivo: string };

/** Confirma só se a soma aprovada no MP cobre o pendente na Shopify (tolerância R$ 0,01). */
export function decidir(pendente: number, refunds: RefundMp[]): Decisao {
  const aprovados = refunds.filter((r) => r.status === "approved");
  if (!aprovados.length) return { confirma: false, motivo: "sem refund aprovado no MP" };
  const valor = Math.round(aprovados.reduce((s, r) => s + Number(r.amount ?? 0), 0) * 100) / 100;
  if (valor + 0.01 < pendente) {
    return { confirma: false, motivo: `refund aprovado no MP (R$ ${valor.toFixed(2)}) menor que o pendente na Shopify (R$ ${pendente.toFixed(2)})` };
  }
  const datas = aprovados.map((r) => r.date_created).filter((d): d is string => !!d).sort();
  return { confirma: true, valor, aprovadoEm: datas.length ? datas[datas.length - 1] : null };
}
