/** Progresso da criação de cards no Bling em lotes (lógica pura, testada). */
export interface ContadoresCriacao {
  criados: number;
  recusados: number;
  erros: number;
}

export function processados(c: ContadoresCriacao): number {
  return c.criados + c.recusados + c.erros;
}

/** Soma o retorno de um lote aos contadores. */
export function somarLote(
  c: ContadoresCriacao,
  d: { criados?: unknown[]; recusados?: unknown[]; falhas?: unknown[] },
): ContadoresCriacao {
  return {
    criados: c.criados + (d.criados?.length ?? 0),
    recusados: c.recusados + (d.recusados?.length ?? 0),
    erros: c.erros + (d.falhas?.length ?? 0),
  };
}

/** ms restantes: média por produto dos lotes concluídos × restantes; null antes do 1º lote. */
export function estimarRestanteMs(decorridoMs: number, feitos: number, total: number): number | null {
  if (feitos <= 0 || decorridoMs <= 0) return null;
  return Math.max(0, total - feitos) * (decorridoMs / feitos);
}

/** "~40 s", "~2 min", "~1 h 05 min". */
export function formatarDuracaoCurta(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `~${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `~${min} min`;
  const h = Math.floor(min / 60);
  return `~${h} h ${String(min % 60).padStart(2, "0")} min`;
}

export function textoRestante(ms: number | null): string {
  return ms === null ? "calculando…" : formatarDuracaoCurta(ms);
}
