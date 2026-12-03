export const ERRO_CODIGO_EXPEDICAO_DIVERGENTE = "código de expedição divergente";

export type DecisaoDestinoNf = {
  podeEnviar: boolean;
  expedicaoCodigo: string;
  statusFila: "erro" | "aguardando_xpm" | null;
  motivo: string | null;
};

/**
 * O destino válido é sempre o código atual do pedido. Reenvio ainda não
 * substituído fica represado mesmo se a fila e o pedido ainda tiverem o código antigo.
 */
export function decidirDestinoNf(
  codigoFila: string,
  codigoPedido: string | null,
  aguardandoSubstituicao: boolean,
): DecisaoDestinoNf {
  if (!aguardandoSubstituicao && codigoFila === codigoPedido) {
    return { podeEnviar: true, expedicaoCodigo: codigoFila, statusFila: null, motivo: null };
  }

  const motivo = aguardandoSubstituicao
    ? `${ERRO_CODIGO_EXPEDICAO_DIVERGENTE}: NF de reenvio ainda não substituída; envio suspenso até a nova expedição.`
    : `${ERRO_CODIGO_EXPEDICAO_DIVERGENTE}: fila ${codigoFila}; pedido ${codigoPedido ?? "ainda sem novo código"}.`;

  return {
    podeEnviar: false,
    // A coluna é obrigatória: sem código novo, preserva o antigo somente como dado
    // histórico da fila bloqueada; o POST fica proibido até o reapontamento.
    expedicaoCodigo: codigoPedido ?? codigoFila,
    statusFila: aguardandoSubstituicao || codigoPedido === null ? "aguardando_xpm" : "erro",
    motivo,
  };
}
