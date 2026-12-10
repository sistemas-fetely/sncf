/**
 * MESA-SP-PRIORIDADE: ordem da Fila pelo "puxar até" e do Despacho pelo status de fechamento,
 * e o selo de corte do dia. Os horários vêm de `vw_mesa_sp_prioridade`; aqui só ordena e formata.
 */
import { ordenarDespacho, type AgendamentoPostagem } from "./agendamentoPostagem";

export type DespachoStatus = "nao_fechou" | "precisa_registrar" | "fecha_sozinho";

export interface PrioridadeMesa {
  modal_previsto?: string | null;
  corte_em?: string | null;
  puxar_ate?: string | null;
  corte_flexivel?: boolean | null;
  despacho_status?: DespachoStatus | string | null;
  despacho_status_motivo?: string | null;
}

const ts = (v?: string | null) => (v ? new Date(v).getTime() : Number.POSITIVE_INFINITY);

/** Fila: `puxar_ate` crescente (nulos no fim), empate por `recebido_em`. */
export function ordenarFila<T extends PrioridadeMesa & { recebido_em: string }>(pedidos: T[]): T[] {
  return [...pedidos].sort((a, b) => ts(a.puxar_ate) - ts(b.puxar_ate) || ts(a.recebido_em) - ts(b.recebido_em));
}

const RANK_STATUS: Record<string, number> = { nao_fechou: 0, precisa_registrar: 1, fecha_sozinho: 2 };
const rankStatus = (s?: string | null) => (s && s in RANK_STATUS ? RANK_STATUS[s] : 3);

/** Despacho: status (não fechou → registrar → fecha sozinho), depois `ordenarDespacho`, depois `corte_em`. */
export function ordenarDespachoPorStatus<T extends PrioridadeMesa & AgendamentoPostagem>(pedidos: T[]): T[] {
  const porCorte = [...pedidos].sort((a, b) => ts(a.corte_em) - ts(b.corte_em));
  return ordenarDespacho(porCorte).sort((a, b) => rankStatus(a.despacho_status) - rankStatus(b.despacho_status));
}

export const contaARegistrar = (pedidos: PrioridadeMesa[]) =>
  pedidos.filter((p) => p.despacho_status === "precisa_registrar" || p.despacho_status === "nao_fechou").length;

export function seloStatusDespacho(s?: string | null): { texto: string; estado: "muted" | "warning" | "destructive" } | null {
  if (s === "fecha_sozinho") return { texto: "Fecha sozinho", estado: "muted" };
  if (s === "precisa_registrar") return { texto: "Registrar", estado: "warning" };
  if (s === "nao_fechou") return { texto: "Não fechou · registrar", estado: "destructive" };
  return null;
}

const FUSO = "America/Sao_Paulo";
const diaSp = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(d);
const horaSp = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(d);
const duracao = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}` : `${min} min`);

/** Selo do corte: só quando o corte é hoje (fuso SP). Vermelho passou do puxar_ate, âmbar < 60 min, neutro senão. */
export function seloCorte(p: PrioridadeMesa, agora: Date, nomeModal: string | null):
  { texto: string; estado: "muted" | "warning" | "destructive" } | null {
  if (!p.corte_em) return null;
  const corte = new Date(p.corte_em);
  if (diaSp(corte) !== diaSp(agora)) return null;
  const nome = nomeModal ?? p.modal_previsto ?? "";
  const parte = p.corte_flexivel ? `ideal até ${horaSp(corte)}` : `corte ${horaSp(corte)}`;
  const faltamMin = Math.max(0, Math.round((corte.getTime() - agora.getTime()) / 60000));
  const texto = [nome, parte, `faltam ${duracao(faltamMin)}`].filter(Boolean).join(" · ");
  const puxar = p.puxar_ate ? new Date(p.puxar_ate).getTime() : corte.getTime();
  const resta = puxar - agora.getTime();
  const estado = resta <= 0 ? "destructive" : resta < 60 * 60000 ? "warning" : "muted";
  return { texto, estado };
}
