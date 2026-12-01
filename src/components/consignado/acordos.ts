import { supabase } from "@/integrations/supabase/client";

export interface AcordoSaldo {
  acordo_id: string; parceiro_id: string; tipo: string; descricao: string;
  valor_teto: number; vigencia_inicio: string | null; vigencia_fim: string | null;
  status: string; lancado: number; abatido: number; a_abater: number; teto_disponivel: number;
  observacao?: string | null;
}
export interface ExtratoConsignado {
  data: string | null; tipo: string; documento: string | null; descricao: string | null;
  ref_id: string; mercadoria: number | null; a_receber: number | null;
}
export interface ItemAcordo { sku: string; quantidade: number; valor_unitario: number }
export const tiposAcordo = { marketing: "Marketing", bonificacao: "Bonificação", outro: "Outro" };
export const tiposLancamento = { dinheiro: "Dinheiro", produto: "Produto" };

// All balance/statement reads must reach the last page, never just PostgREST's default window.
export async function lerListaConsignado<T>(consulta: (inicio: number, fim: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const linhas: T[] = [];
  for (let inicio = 0; ; inicio += 500) {
    const { data, error } = await consulta(inicio, inicio + 499);
    if (error) throw new Error(error.message);
    const pagina = (data ?? []) as T[];
    linhas.push(...pagina);
    if (pagina.length < 500) return linhas;
  }
}
export function lerAcordos(parceiroId: string) {
  return lerListaConsignado<AcordoSaldo>((inicio, fim) => (supabase as any)
    .from("vw_consignado_acordo_saldo").select("*").eq("parceiro_id", parceiroId)
    .order("acordo_id").range(inicio, fim));
}
export function abatimentoPrevisto(acordos: AcordoSaldo[]) {
  return Math.round(acordos.filter(a => a.status === "ativo").reduce((s, a) => s + Number(a.a_abater ?? 0), 0) * 100) / 100;
}
// Running balances accumulate oldest → newest; input/output stay in display order (newest first).
export function saldosAcumulados<T extends ExtratoConsignado>(linhas: T[]): (T & { saldo_mercadoria: number; saldo_a_receber: number })[] {
  let m = 0, r = 0;
  const cronologico = [...linhas].reverse().map(l => {
    m = Math.round((m + Number(l.mercadoria ?? 0)) * 100) / 100;
    r = Math.round((r + Number(l.a_receber ?? 0)) * 100) / 100;
    return { ...l, saldo_mercadoria: m, saldo_a_receber: r };
  });
  return cronologico.reverse();
}
export function totaisLancamentosPorAcordo(lancamentos: { acordo_id: string; valor: number; status: string }[]) {
  const total: Record<string, number> = {};
  for (const l of lancamentos) if (l.status !== "cancelado") total[l.acordo_id] = Math.round(((total[l.acordo_id] ?? 0) + Number(l.valor ?? 0)) * 100) / 100;
  return total;
}
export function totaisExtrato(linhas: ExtratoConsignado[]) {
  const mercadoria = Math.round(linhas.reduce((s, l) => s + Number(l.mercadoria ?? 0), 0) * 100) / 100;
  const aReceber = Math.round(linhas.reduce((s, l) => s + Number(l.a_receber ?? 0), 0) * 100) / 100;
  return { mercadoria, aReceber, exposicao: Math.round((mercadoria + aReceber) * 100) / 100 };
}
export function valorProdutos(itens: ItemAcordo[]) {
  return Math.round(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0) * 100) / 100;
}
export function validarItensAcordo(itens: ItemAcordo[]) {
  if (!itens.length || itens.some(i => !i.sku.trim() || !Number.isFinite(i.quantidade) || i.quantidade <= 0 || !Number.isFinite(i.valor_unitario) || i.valor_unitario < 0)) {
    throw new Error("Preencha SKU, quantidade positiva e valor unitário em todas as linhas.");
  }
  if (valorProdutos(itens) <= 0) throw new Error("Valor do lançamento deve ser maior que zero.");
  return itens.map(i => ({ ...i, sku: i.sku.trim() }));
}
export function valoresAcertoAcordo(venda: number | null, abatimento: number) {
  return { abatimento, aPagar: Math.round((Number(venda ?? 0) - abatimento) * 100) / 100 };
}
export function conferirRespostaAcordo(data: { ok?: boolean; erro?: string; error?: string; mensagem?: string } | null) {
  if (!data || data.ok !== true) throw new Error(data?.erro ?? data?.error ?? data?.mensagem ?? "O banco não confirmou a operação.");
}