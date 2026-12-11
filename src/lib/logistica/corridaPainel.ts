// LALAMOVE-PAINEL-ENTREGAS: contas puras do Painel/Entregas de transportadora por corrida (views vw_corrida_*).
export type PeriodoPainel = "3m" | "6m" | "12m" | "ano";

export interface MesCorrida {
  mes: string; corridas: number; km_total: number | null; custo_total: number | null; pedidos: number;
  cobrado: number; pago_entregas: number; margem_entregas: number; custo_trocas: number; custo_internas: number;
  corridas_a_classificar: number; custo_a_classificar: number; resultado: number;
  venda?: number | null; recuperacao_pct?: number | null; frete_sobre_venda_pct?: number | null;
  frete_cobrado_sobre_venda_pct?: number | null; subsidio_sobre_venda_pct?: number | null;
}
export interface VeiculoMes { mes: string | null; veiculo: string | null; corridas: number | null; km_total: number | null; custo_total: number | null }
export interface EntregaCorrida {
  pedido_id: string; id_externo: string | null; cliente: string | null; situacao: "entregue" | "em_entrega" | "aguardando_relatorio";
  saiu_em: string | null; entregue_em: string | null; corridas: number; km: number | null; veiculo: string | null; referencias: string | null;
  cobrado: number; pago_entrega: number | null; pago_troca: number | null; diferenca: number | null;
}

const n = (v: number | null | undefined) => Number(v ?? 0);

/** Primeiro mês do período (YYYY-MM-01), no calendário de São Paulo. */
export function inicioPeriodo(p: PeriodoPainel, agora = new Date()): string {
  const [a, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" })
    .format(agora).split("-").map(Number);
  if (p === "ano") return `${a}-01-01`;
  const k = p === "3m" ? 3 : p === "6m" ? 6 : 12;
  const d = new Date(Date.UTC(a, m - 1 - (k - 1), 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function resumoPeriodo(meses: MesCorrida[]) {
  const s = meses.reduce((t, r) => ({
    custo: t.custo + n(r.custo_total), corridas: t.corridas + n(r.corridas), km: t.km + n(r.km_total),
    pedidos: t.pedidos + n(r.pedidos), cobrado: t.cobrado + n(r.cobrado), pago: t.pago + n(r.pago_entregas),
    venda: t.venda + n(r.venda), aClassificar: t.aClassificar + n(r.corridas_a_classificar), custoAClassificar: t.custoAClassificar + n(r.custo_a_classificar),
  }), { custo: 0, corridas: 0, km: 0, pedidos: 0, cobrado: 0, pago: 0, venda: 0, aClassificar: 0, custoAClassificar: 0 });
  return {
    ...s,
    custoKm: s.km > 0 ? s.custo / s.km : null,
    pagoMedio: s.pedidos > 0 ? s.pago / s.pedidos : null,
    cobradoMedio: s.pedidos > 0 ? s.cobrado / s.pedidos : null,
    resultado: s.cobrado - s.custo,
    // Percentuais do período saem das SOMAS dos meses, nunca da média dos percentuais; só entregas.
    recuperacaoPct: s.pago > 0 ? (100 * s.cobrado) / s.pago : null,
    freteSobreVendaPct: s.venda > 0 ? (100 * s.pago) / s.venda : null,
    freteCobradoSobreVendaPct: s.venda > 0 ? (100 * s.cobrado) / s.venda : null,
    subsidioSobreVendaPct: s.venda > 0 ? (100 * (s.pago - s.cobrado)) / s.venda : null,
  };
}

export function agregarVeiculos(linhas: VeiculoMes[], de: string) {
  const m = new Map<string, { veiculo: string; corridas: number; km: number; custo: number }>();
  for (const r of linhas) {
    if (!r.mes || r.mes < de) continue;
    const v = r.veiculo ?? "—";
    const a = m.get(v) ?? { veiculo: v, corridas: 0, km: 0, custo: 0 };
    a.corridas += n(r.corridas); a.km += n(r.km_total); a.custo += n(r.custo_total);
    m.set(v, a);
  }
  return [...m.values()].map((a) => ({ ...a, porKm: a.km > 0 ? a.custo / a.km : null })).sort((a, b) => b.custo - a.custo);
}

export const emAndamento = (r: EntregaCorrida) => r.situacao === "aguardando_relatorio" || r.situacao === "em_entrega";

/** Aguardando relatório há mais de 2 dias desde a saída: suspeita de não ter saído por esta transportadora. */
export function aguardandoDemais(r: EntregaCorrida, agora = Date.now()): boolean {
  if (r.situacao !== "aguardando_relatorio" || !r.saiu_em) return false;
  const t = new Date(r.saiu_em).getTime();
  return !Number.isNaN(t) && agora - t > 2 * 86400000;
}

export function totaisEntregues(linhas: EntregaCorrida[]) {
  return linhas.reduce((t, r) => ({
    cobrado: t.cobrado + n(r.cobrado), pago: t.pago + n(r.pago_entrega), troca: t.troca + n(r.pago_troca), diferenca: t.diferenca + n(r.diferenca),
  }), { cobrado: 0, pago: 0, troca: 0, diferenca: 0 });
}

export function buscarEntregas(linhas: EntregaCorrida[], busca: string) {
  const q = busca.trim().toLocaleLowerCase("pt-BR");
  if (!q) return linhas;
  return linhas.filter((r) => [r.id_externo, r.cliente, r.referencias].some((v) => v?.toLocaleLowerCase("pt-BR").includes(q)));
}
