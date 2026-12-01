import Decimal from "npm:decimal.js@10.6.0";
import type { DadosTrs } from "../_shared/nf-direta/gerar.ts";

export type Lancamento = { id: string; tipo: string; status: string; nf_bonificacao_id: string | null; itens: unknown };
export type ItemLancamento = { sku: string; quantidade: number; valor: number };

export const referenciaBonificacao = (lancamentoId: string) => `BON-${lancamentoId.replace(/-/g, "").slice(0, 10).toUpperCase()}`;
export const cfopBonificacao = (ufOrigem: string | null, ufDestino: string | null) => {
  const o = (ufOrigem ?? "").trim().toUpperCase(), d = (ufDestino ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(o) || !/^[A-Z]{2}$/.test(d)) throw new Error("UF do CD emitente ou do parceiro ausente — nada foi criado.");
  return o === d ? "5910" : "6910";
};
export function recusaLancamento(l: Lancamento): string | null {
  if (l.tipo !== "produto" || l.status !== "efetivado") return "Só lançamento de produto efetivado (baixa de estoque) gera NF de bonificação.";
  if (l.nf_bonificacao_id) return "Lançamento já tem NF de bonificação.";
  return null;
}
// Preço com 4 casas, igual ao acerto; quantidades positivas; sem SKU repetido silencioso.
export function itensLancamento(itens: unknown): ItemLancamento[] {
  if (!Array.isArray(itens) || !itens.length) throw new Error("Lançamento sem itens — nada foi criado.");
  return itens.map((i, n) => {
    const r = (i ?? {}) as Record<string, unknown>;
    const sku = String(r.sku ?? "").trim(), quantidade = Number(r.quantidade), valor = Number(r.valor_unitario);
    if (!sku) throw new Error(`Item ${n + 1} sem SKU do SNCF — nada foi criado.`);
    if (!Number.isFinite(quantidade) || quantidade <= 0) throw new Error(`Item ${sku} com quantidade inválida — nada foi criado.`);
    if (!Number.isFinite(valor) || valor < 0) throw new Error(`Item ${sku} com valor inválido — nada foi criado.`);
    return { sku, quantidade, valor: new Decimal(valor).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber() };
  });
}
export const valorEsperadoBonificacao = (itens: { quantidade: number; valor: number }[]) =>
  itens.reduce((t, i) => t.plus(new Decimal(i.quantidade).times(i.valor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)), new Decimal(0)).toNumber();
export const observacaoBonificacao = (nfParceiro: string | null, acordo: string | null, referencia: string) =>
  `Bonificação para ação de marketing · ref. NF ${nfParceiro ?? "não informada"} (devolução 6918) · Acordo ${acordo ?? "sem descrição"} · ${referencia} via SNCF.`;
export function dadosBonificacao(l: Pick<Lancamento, "id">, d: Pick<DadosTrs, "naturezaId" | "lojaId" | "contato" | "itens">, nfParceiro: string | null, acordo: string | null): DadosTrs & { valorEsperado: number } {
  const documento = d.contato.numeroDocumento.replace(/\D/g, "");
  if (!/^\d{11}$|^\d{14}$/.test(documento) || !Number.isSafeInteger(d.contato.id) || d.contato.id <= 0) throw new Error("Parceiro sem documento ou contato válido no Bling — nada foi criado.");
  const referencia = referenciaBonificacao(l.id);
  return { ...d, codigo: referencia, referencia, contato: { ...d.contato, numeroDocumento: documento }, destinatarioDocumento: documento,
    valorEsperado: valorEsperadoBonificacao(d.itens), descricaoDocumento: "NF de bonificação do acordo", transporte: { fretePorConta: 9 },
    observacao: observacaoBonificacao(nfParceiro, acordo, referencia) };
}
