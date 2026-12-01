import { chaveIdempotenciaResend } from "../_shared/resend-idempotencia.ts";

// Somente os disparadores de cobrança/boletos e pacote autorizados nesta frente.
const MODELOS = new Set([
  "link-cobranca", "boleto-safra", "boleto-safra-lote", "cobranca-pedido",
  "regua-cobranca", "nf-entrega-boleto", "nf-pagamento", "pagamento-solicitacao",
  "pacote-fiscal-contador",
]);

export function chaveDoEnvio(
  modelo: string, chaveRegistro: string, assunto: string, tentativa: number | string,
): Promise<string> {
  return MODELOS.has(modelo)
    ? chaveIdempotenciaResend(chaveRegistro, assunto, tentativa)
    : Promise.resolve(chaveRegistro);
}