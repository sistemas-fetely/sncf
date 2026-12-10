/** DEV-REPOSICAO-GARANTIA F1: para que um clone de Venda Direta foi criado. */
export type FinalidadeClone = "reposicao_garantia" | "bonificacao" | "nova_venda";

export const FINALIDADES_CLONE: { valor: FinalidadeClone; titulo: string; detalhe: string }[] = [
  { valor: "reposicao_garantia", titulo: "Reposição em garantia", detalhe: "Cliente não recebeu, recebeu avariado ou errado." },
  { valor: "bonificacao", titulo: "Outra bonificação", detalhe: "Brinde, cortesia, amostra." },
  { valor: "nova_venda", titulo: "Pedido novo cobrado", detalhe: "Venda normal, pagamento livre." },
];

export function lerFinalidadeClone(v: string | null | undefined): FinalidadeClone | null {
  return v === "reposicao_garantia" || v === "bonificacao" || v === "nova_venda" ? v : null;
}

export interface MotivoConcessao { codigo: string; nome: string; cobravel_de_terceiro: boolean; responsavel_tipo: string }

/** Motivo de prejuízo = cobrável de terceiro ou responsável fora da Fetely (mesma regra do banco). */
export const ehMotivoPrejuizo = (m: Pick<MotivoConcessao, "cobravel_de_terceiro" | "responsavel_tipo">) =>
  m.cobravel_de_terceiro || m.responsavel_tipo !== "interno";

/** Garantia só aceita prejuízo; outra bonificação só motivos internos; sem finalidade (ou pedido novo), todos. */
export function motivosDaFinalidade<T extends MotivoConcessao>(f: FinalidadeClone | null, motivos: T[]): T[] {
  if (f === "reposicao_garantia") return motivos.filter(ehMotivoPrejuizo);
  if (f === "bonificacao") return motivos.filter((m) => !ehMotivoPrejuizo(m));
  return motivos;
}

/** Garantia trava o pagamento em Bonificação; outra bonificação só pré-seleciona. */
export const pagamentoTravadoEmBonificacao = (f: FinalidadeClone | null) => f === "reposicao_garantia";
export const pagamentoInicialDaFinalidade = (f: FinalidadeClone | null): "bonificacao" | null => (f === "reposicao_garantia" || f === "bonificacao" ? "bonificacao" : null);
export const motivoInicialDaFinalidade = (f: FinalidadeClone | null) => (f === "reposicao_garantia" ? "extravio_transporte" : f === "bonificacao" ? "brinde" : null);
export const tituloFinalidade = (f: FinalidadeClone | null) => FINALIDADES_CLONE.find((x) => x.valor === f)?.titulo ?? null;
