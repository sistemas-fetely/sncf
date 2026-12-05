// VD-DESPACHAR-ATE: a data limite vem pronta do banco (fn_vd_despacho_alvo / fn_vd_despacho_calc).
// Aqui só se escreve o texto, o tom e o aviso; nenhuma regra de prazo é recalculada no front.
import { fmtDataIso } from "./expectativaCliente";

export interface DespachoAlvo {
  despachar_ate?: string | null;
  despacho_rotulo?: string | null; // 'despachar' | 'separar'
  despacho_situacao?: string | null; // 'ok' | 'hoje' | 'atrasado' | null
  despacho_motivo_sem_data?: string | null;
  despacho_servico?: string | null;
  despacho_prazo_dias?: number | null;
}

export type TomDespacho = "normal" | "atencao" | "erro";

const SERVICOS: Record<string, string> = {
  sedex: "SEDEX", sedex10: "SEDEX 10", sedex12: "SEDEX 12", sedex_hoje: "SEDEX Hoje", pac: "PAC",
  frete_fetely: "Frete Fetely", transportadora: "transportadora", retirada: "retirada",
};
export function rotuloServico(s: string | null | undefined): string {
  if (!s) return "contratado";
  return SERVICOS[s.toLowerCase()] ?? s;
}

export function tomDespacho(d: DespachoAlvo): TomDespacho {
  if (d.despacho_situacao === "atrasado") return "erro";
  if (d.despacho_situacao === "hoje") return "atencao";
  return "normal";
}

const verbo = (d: DespachoAlvo) => (d.despacho_rotulo === "separar" ? "separar" : "despachar");

/** "despachar até dd/mm" / "separar até dd/mm"; sem prazo: "espera dd/mm · sem prazo do frete". */
export function textoDespacho(d: DespachoAlvo, expectativa: string | null | undefined, maiuscula = false): string | null {
  if (!expectativa) return null;
  let t: string;
  if (d.despachar_ate) t = `${verbo(d)} até ${fmtDataIso(d.despachar_ate, true)}`;
  else if (d.despacho_motivo_sem_data) t = `espera ${fmtDataIso(expectativa, true)} · sem prazo do frete`;
  else return null;
  return maiuscula ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

const dias = (n: number) => `${n} dia${n === 1 ? "" : "s"} út${n === 1 ? "il" : "eis"}`;

/** Tooltip: "Cliente espera receber em dd/mm · frete SEDEX 1 dia útil". */
export function tooltipDespacho(d: DespachoAlvo, expectativa: string | null | undefined): string | null {
  if (!expectativa) return null;
  const base = `Cliente espera receber em ${fmtDataIso(expectativa, true)}`;
  if (d.despacho_rotulo === "separar") return `${base} · retirada/entrega imediata`;
  if (d.despacho_prazo_dias == null) return `${base} · sem prazo do frete contratado`;
  return `${base} · frete ${rotuloServico(d.despacho_servico)} ${dias(d.despacho_prazo_dias)}`;
}

/** Aviso ao vendedor (não bloqueia): o frete contratado não chega até a data esperada. */
export function avisoFreteNaoChega(d: DespachoAlvo, expectativa: string | null | undefined, hoje: string): string | null {
  if (!expectativa || !d.despachar_ate || d.despacho_rotulo === "separar") return null;
  if (d.despachar_ate >= hoje) return null;
  return `Com ${rotuloServico(d.despacho_servico)} o pedido não chega até ${fmtDataIso(expectativa, true)}. Considere outro frete.`;
}
