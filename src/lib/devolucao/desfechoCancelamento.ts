import { DESFECHO_ROTULO } from "@/lib/devolucao/naoEntregue";

export type OpcaoDesfecho = { value: string; label: string };

export const OPCOES_DESFECHO_SITE_SP: readonly OpcaoDesfecho[] = [
  { value: "haver", label: "Crédito para outro pedido (troca ou abatimento)" },
  { value: "reembolso", label: "Reembolso (PIX ou cartão)" },
  { value: "nenhum", label: "A definir" },
];

/** Site SP com NF sem nada pago (bonificação/garantia): a única saída é sem ressarcimento. */
export const OPCAO_SEM_RESSARCIMENTO: OpcaoDesfecho = { value: "sem_ressarcimento", label: DESFECHO_ROTULO.sem_ressarcimento };

export function opcoesDesfechoSiteSp(nadaPago: boolean): readonly OpcaoDesfecho[] {
  return nadaPago ? [OPCAO_SEM_RESSARCIMENTO] : OPCOES_DESFECHO_SITE_SP;
}

export function desfechoAoMudarContexto({ atual, b2bParcial, bloqueiaCredito, siteSpComNf, nadaPago = false }: {
  atual: string;
  b2bParcial: boolean;
  bloqueiaCredito: boolean;
  siteSpComNf: boolean;
  nadaPago?: boolean;
}): string {
  if (siteSpComNf && nadaPago) return "sem_ressarcimento";
  if (b2bParcial && (atual === "" || (bloqueiaCredito && (atual === "haver" || atual === "reembolso")))) return "nenhum";
  if (siteSpComNf) return OPCOES_DESFECHO_SITE_SP.some((opcao) => opcao.value === atual) ? atual : "";
  if (!b2bParcial && (atual === "abater_divida" || atual === "nenhum")) return "";
  return atual;
}

export function podeVerPreviaSiteSp(siteSpComNf: boolean, desfecho: string, nadaPago = false): boolean {
  if (!siteSpComNf) return true;
  return opcoesDesfechoSiteSp(nadaPago).some((o) => o.value === desfecho);
}

/** O que falta para "Ver o que vai acontecer" (null = nada falta). */
export function faltaParaPrevia(f: { motivoOk: boolean; parcialOk: boolean; esteiraOk: boolean; desfechoOk: boolean }): string | null {
  if (!f.esteiraOk) return "Esta esteira não está disponível para o momento do pedido";
  if (!f.motivoOk) return "Informe o motivo (mínimo 5 caracteres)";
  if (!f.parcialOk) return "Escolha os itens e quantidades da devolução parcial";
  if (!f.desfechoOk) return "Escolha o desfecho";
  return null;
}

/** O que falta para "Confirmar" (null = pode confirmar). */
export function faltaParaConfirmar(f: { temPrevia: boolean; podeExecutar: boolean; devolucaoAberta: boolean }): string | null {
  if (f.devolucaoAberta) return "O pedido já tem devolução aberta";
  if (!f.temPrevia) return "Veja o que vai acontecer antes de confirmar";
  if (!f.podeExecutar) return "Resolva as pendências da prévia";
  return null;
}

/** Botão "Sem ressarcimento (nada pago)" na gaveta: devolução ainda sem desfecho, aberta e nada pago no pedido. */
export function podeSemRessarcimento({ desfecho, status, nadaPago }: { desfecho: string | null; status: string | null; nadaPago: boolean | null | undefined }): boolean {
  return desfecho === "nenhum" && nadaPago === true && !["encerrada", "cancelada"].includes(status ?? "");
}

export function podeLiberarCreditoAntesConferencia({ canal, desfecho, haverId, status, admin }: {
  canal: string | null;
  desfecho: string | null;
  haverId: string | null;
  status: string | null;
  admin: boolean;
}): boolean {
  return admin && canal === "site_sp" && desfecho === "haver" && !haverId && !["encerrada", "cancelada"].includes(status ?? "");
}
