export interface HaverVD { id: string; saldo: number | string; created_at: string }
export interface PedidoCreditoVD {
  situacao?: string | null;
  cancelado_em?: string | null;
  pagamento_confirmado_em?: string | null;
}
export interface AplicacaoCreditoVD {
  ok: boolean;
  caso: "haver_cobre_pedido" | "diferenca_a_cobrar";
  valor_aplicado: number;
  diferenca: number;
}

export function podeUsarCreditoVD(pedido: PedidoCreditoVD | null, saldo: number) {
  return !!pedido && pedido.situacao === "aguardando_pagamento" &&
    !pedido.cancelado_em && !pedido.pagamento_confirmado_em && saldo > 0;
}

export function resumoCreditoVD(valorPedido: number, creditoAplicado: number, saldo: number) {
  const restante = Math.max(0, Math.round((valorPedido - creditoAplicado) * 100) / 100);
  const diferenca = Math.round((restante - saldo) * 100) / 100;
  return { restante, falta: Math.max(0, diferenca), sobra: Math.max(0, -diferenca),
    caso: diferenca > 0 ? "falta" : diferenca < 0 ? "sobra" : "cobre" };
}

/** Each RPC owns its locks, amount and transition; stop as soon as it covers the order. */
export async function aplicarCreditosFIFO(
  haveres: HaverVD[], aplicar: (id: string) => Promise<AplicacaoCreditoVD>,
) {
  const fila = [...haveres].filter((h) => Number(h.saldo) > 0)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  if (!fila.length) throw new Error("Nenhum crédito disponível para este cliente.");
  let totalAplicado = 0;
  let resultado: AplicacaoCreditoVD | undefined;
  for (const h of fila) {
    resultado = await aplicar(h.id);
    if (!resultado?.ok || !["haver_cobre_pedido", "diferenca_a_cobrar"].includes(resultado.caso) ||
        !Number.isFinite(Number(resultado.valor_aplicado)) || Number(resultado.valor_aplicado) <= 0 ||
        !Number.isFinite(Number(resultado.diferenca)) || Number(resultado.diferenca) < 0) {
      throw new Error("Resposta inválida ao aplicar crédito no pedido.");
    }
    totalAplicado = Math.round((totalAplicado + Number(resultado.valor_aplicado)) * 100) / 100;
    if (resultado.caso === "haver_cobre_pedido") break;
  }
  if (!resultado) throw new Error("Nenhum crédito foi aplicado.");
  return { ...resultado, totalAplicado };
}

export type CreditoAplicadoVD = AplicacaoCreditoVD & { totalAplicado: number };

/** Keep the committed credit before rebuilding so a retry cannot consume it twice. */
export async function concluirCreditoVD<T>(
  anterior: CreditoAplicadoVD | null,
  aplicar: () => Promise<CreditoAplicadoVD>,
  registrar: (r: CreditoAplicadoVD) => void,
  remontar: () => Promise<T>,
) {
  const aplicado = anterior ?? await aplicar();
  registrar(aplicado);
  const pagamento = aplicado.caso === "diferenca_a_cobrar" ? await remontar() : null;
  return { aplicado, pagamento };
}