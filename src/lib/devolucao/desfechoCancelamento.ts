export type OpcaoDesfecho = { value: string; label: string };

export const OPCOES_DESFECHO_SITE_SP: readonly OpcaoDesfecho[] = [
  { value: "haver", label: "Crédito para outro pedido (troca ou abatimento)" },
  { value: "reembolso", label: "Reembolso (PIX ou cartão)" },
  { value: "nenhum", label: "A definir" },
];

export function desfechoAoMudarContexto({ atual, b2bParcial, bloqueiaCredito, siteSpComNf }: {
  atual: string;
  b2bParcial: boolean;
  bloqueiaCredito: boolean;
  siteSpComNf: boolean;
}): string {
  if (b2bParcial && (atual === "" || (bloqueiaCredito && (atual === "haver" || atual === "reembolso")))) return "nenhum";
  if (siteSpComNf) return OPCOES_DESFECHO_SITE_SP.some((opcao) => opcao.value === atual) ? atual : "";
  if (!b2bParcial && (atual === "abater_divida" || atual === "nenhum")) return "";
  return atual;
}

export function podeVerPreviaSiteSp(siteSpComNf: boolean, desfecho: string): boolean {
  return !siteSpComNf || desfecho !== "";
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
