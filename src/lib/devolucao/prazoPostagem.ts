/** Reversa awaiting the customer's posting: deadline (days since opening) comes from processo_regra DEV-PRZ-SEM-POSTAGEM. */
export type EstadoPostagem = { aguardando: boolean; vencido: boolean; dias: number };

export function estadoPostagem(
  d: { reversa_origem: string | null; rastreio_status: string | null; dias_desde: number | null; e3_recebida?: boolean | null },
  prazoDias: number | null | undefined,
): EstadoPostagem {
  const dias = Number(d.dias_desde ?? 0);
  const aguardando = !!d.reversa_origem && d.rastreio_status == null && !d.e3_recebida;
  return { aguardando, vencido: aguardando && prazoDias != null && dias >= prazoDias, dias };
}

/** Index of the current step: first applicable step not yet done (-1 when all done). */
export function etapaAtual(passos: { feito: boolean; naoAplica: boolean }[]): number {
  return passos.findIndex(p => !p.feito && !p.naoAplica);
}
