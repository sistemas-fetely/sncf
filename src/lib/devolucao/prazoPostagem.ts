/** Reversa awaiting the customer's posting: deadline (days since opening) comes from processo_regra DEV-PRZ-SEM-POSTAGEM. */
export type EstadoPostagem = { aguardando: boolean; vencido: boolean; dias: number };

/** Posted by either source: SRO tracking status or Correios pre-posting "Postado" (code 3) — same rule as the process engine. */
export function postadaReversa(d: { rastreio_status: string | null; reversa_status_cod?: number | null; reversa_status?: string | null }): boolean {
  return d.rastreio_status != null || d.reversa_status_cod === 3 || /^postado/i.test((d.reversa_status ?? "").trim());
}

export function estadoPostagem(
  d: { reversa_origem: string | null; rastreio_status: string | null; dias_desde: number | null; e3_recebida?: boolean | null; reversa_status_cod?: number | null; reversa_status?: string | null },
  prazoDias: number | null | undefined,
): EstadoPostagem {
  const dias = Number(d.dias_desde ?? 0);
  const aguardando = !!d.reversa_origem && !postadaReversa(d) && !d.e3_recebida;
  return { aguardando, vencido: aguardando && prazoDias != null && dias >= prazoDias, dias };
}

/** Index of the current step: first applicable step not yet done (-1 when all done). */
export function etapaAtual(passos: { feito: boolean; naoAplica: boolean }[]): number {
  return passos.findIndex(p => !p.feito && !p.naoAplica);
}

/** Real reverse-label status from Correios pre-posting v2 (devolucao.reversa_*). null = never queried → keep the day-based deduction. */
export type StatusEtiqueta = { texto: string; destaque: boolean; expirada: boolean; consultado: string };
type ReversaCols = { reversa_status?: string | null; reversa_status_em?: string | null; reversa_prazo_postagem?: string | null; reversa_consultado_em?: string | null };
const ddmm = (iso: string | null | undefined) => {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.length <= 10 ? iso : new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }));
  return m ? `${m[3]}/${m[2]}` : null;
};
export function haQuanto(iso: string, agora: Date = new Date()): string {
  const min = Math.max(0, Math.round((agora.getTime() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} dias`;
}
export function statusEtiqueta(d: ReversaCols, agora: Date = new Date()): StatusEtiqueta | null {
  if (!d.reversa_consultado_em) return null;
  const consultado = haQuanto(d.reversa_consultado_em, agora);
  const s = (d.reversa_status ?? "").trim();
  const n = s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const prazo = ddmm(d.reversa_prazo_postagem), em = ddmm(d.reversa_status_em);
  if (!s) return { texto: "Etiqueta não encontrada nos Correios", destaque: false, expirada: false, consultado };
  if (n.includes("expir")) return { texto: `Expirada em ${prazo ?? em ?? "?"} — cliente não postou`, destaque: true, expirada: true, consultado };
  if (n.includes("cancel")) return { texto: `Cancelada${em ? ` em ${em}` : ""}`, destaque: true, expirada: false, consultado };
  if (n.includes("postad") && !n.includes("pre")) return { texto: `Postada${em ? ` ${em}` : ""}`, destaque: false, expirada: false, consultado };
  if (n.includes("pre") || n.includes("aguard") || n.includes("ativ")) return { texto: `Aguardando postagem${prazo ? ` · vence ${prazo}` : ""}`, destaque: false, expirada: false, consultado };
  return { texto: `${s}${em ? ` · ${em}` : ""}`, destaque: false, expirada: false, consultado };
}
