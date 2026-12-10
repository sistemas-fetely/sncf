/**
 * VD-EDITAR-ATE-SEPARACAO (etapa 1): leitura do contrato de `fn_vd_permissoes_edicao`.
 * A regra vive no banco; aqui só se interpreta o jsonb para a tela (nunca se decide a janela no front).
 */
export type CampoEdicaoVD = "itens" | "cliente" | "entrega" | "cd" | "meio_pagamento" | "observacoes" | "instrucao_expedicao";
export type SituacaoPagamentoVD = "aguardando" | "pago" | "sem_cobranca";

export interface CampoPermissaoVD { pode: boolean; motivo: string | null; regra_valor: string | null; rotulo: string }
export interface PermissoesEdicaoVD {
  pedido_id: string;
  id_externo: string | null;
  janela_aberta: boolean;
  motivo_bloqueio: string | null;
  situacao_pagamento: SituacaoPagamentoVD;
  campos: Partial<Record<CampoEdicaoVD, CampoPermissaoVD>>;
}

export const MENSAGEM_D1_VD =
  "Pedido pago: mudança de valor fica para a etapa 2 (diferença de pagamento). Ajuste sem mudar o total ou cancele o pedido.";

/** Campo ausente na resposta = travado (fail-closed), com o motivo da janela quando houver. */
export function campoVD(p: PermissoesEdicaoVD | null | undefined, campo: CampoEdicaoVD): { pode: boolean; motivo: string | null } {
  const c = p?.campos?.[campo];
  if (!p || !c) return { pode: false, motivo: p?.motivo_bloqueio ?? null };
  return { pode: !!c.pode, motivo: c.pode ? null : c.motivo ?? p.motivo_bloqueio ?? null };
}

/** Aviso D1 antes de salvar: pedido pago cujo total mudaria (o banco recusa do mesmo jeito). */
export function avisoTotalVD(p: PermissoesEdicaoVD | null | undefined, totalAtual: number, totalNovo: number): string | null {
  if (p?.situacao_pagamento !== "pago") return null;
  return Math.round(totalAtual * 100) === Math.round(totalNovo * 100) ? null : MENSAGEM_D1_VD;
}

/** Meio só vai para a gravação quando o campo está liberado e mudou; senão o pagamento fica intocado. */
export function meioParaGravarVD(p: PermissoesEdicaoVD | null | undefined, meio: string, meioOriginal: string): string | null {
  return campoVD(p, "meio_pagamento").pode && meio !== meioOriginal ? meio : null;
}
