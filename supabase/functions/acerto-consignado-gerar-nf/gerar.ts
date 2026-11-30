import { payloadTrs, type DadosTrs, type CriterioNfDireta } from "../_shared/nf-direta/gerar.ts";
import Decimal from "npm:decimal.js@10.6.0";

export type Acerto = { id: string; numero: string; competencia: string; status: string; consignado_modelo: string; pedido_sintetico_id: string | null; nf_id: string | null; valor_total: number; parceiro_id: string };
export type Remessa = { numero: string | null; emitente_cnpj: string | null; itens_json: unknown };
// NF-e totaliza os produtos em centavos por linha, sem reduzir o preço FIFO.
export function valorEsperadoAcerto(itens: DadosTrs["itens"]): number {
  return itens.reduce((total, item) => total.plus(new Decimal(item.quantidade).times(item.valor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)), new Decimal(0)).toNumber();
}
export function alertaValorAcerto(a: Acerto, valorEsperado: number): string | null {
  if (new Decimal(valorEsperado).minus(a.valor_total).abs().lte("0.02")) return null;
  return `Alerta de valor do acerto ${a.numero}: total NF-e por linha R$ ${new Decimal(valorEsperado).toFixed(2)} diverge do total do acerto R$ ${new Decimal(a.valor_total).toFixed(2)} em mais de R$ 0,02 — emissão mantida com o total NF-e por linha.`;
}
export function recusaAcerto(a: Acerto, nfNumero?: string | null): string | null {
  if (a.nf_id) return `Acerto já tem NF nº ${nfNumero ?? "não informado"}`;
  if (a.status !== "confirmado") return "Acerto precisa estar confirmado para emitir NF de venda.";
  if (a.consignado_modelo !== "consignacao_fiscal") return "NF de venda do acerto disponível apenas para consignação fiscal.";
  if (!a.pedido_sintetico_id) return "Acerto sem pedido sintético — nada foi criado.";
  return null;
}
export function ehRemessa(n: Remessa): boolean {
  return Array.isArray(n.itens_json) && n.itens_json.some(i => i && typeof i === "object" && ["5917", "6917"].includes(String(i.cfop).replace(/\D/g, "")));
}
export function centroDasRemessas(remessas: Remessa[], centros: { codigo: string; cnpj_emitente: string | null }[]): string {
  const documento = remessas.find(ehRemessa)?.emitente_cnpj?.replace(/\D/g, "");
  return (documento ? centros.find(c => c.cnpj_emitente?.replace(/\D/g, "") === documento)?.codigo : null) ?? "XPM-SC";
}
export function dadosAcerto(a: Acerto, d: Pick<DadosTrs, "naturezaId" | "lojaId" | "contato" | "itens">, remessas: Remessa[]): DadosTrs & { valorEsperado: number } {
  const documento = d.contato.numeroDocumento.replace(/\D/g, "");
  if (!/^\d{14}$/.test(documento) || !Number.isSafeInteger(d.contato.id) || d.contato.id <= 0) throw new Error("Parceiro sem CNPJ ou contato válido no Bling — nada foi criado.");
  if (!/^ACE-\d{6}-\d+$/.test(a.numero) || !/^\d{4}-\d{2}-\d{2}$/.test(a.competencia)) throw new Error("Número ou competência do acerto inválidos.");
  if (!Number.isFinite(a.valor_total) || a.valor_total <= 0) throw new Error("Acerto sem valor total válido — nada foi criado.");
  const numeros = [...new Set(remessas.filter(ehRemessa).map(n => n.numero).filter((n): n is string => !!n))];
  return { ...d, codigo: a.numero, referencia: `${a.numero}-R01`, contato: { ...d.contato, numeroDocumento: documento }, destinatarioDocumento: documento, valorEsperado: valorEsperadoAcerto(d.itens),
    descricaoDocumento: "NF de venda do acerto", transporte: { fretePorConta: 9 },
    observacao: `Venda de mercadoria remetida em consignação — acerto ${a.numero} (competência ${a.competencia.slice(5, 7)}/${a.competencia.slice(0, 4)}), ref. NF(s) de remessa ${numeros.join(", ") || "não informadas"} · via SNCF.` };
}
export const payloadAcerto = (a: Acerto, d: Pick<DadosTrs, "naturezaId" | "lojaId" | "contato" | "itens">, remessas: Remessa[], agora = new Date()) => payloadTrs(dadosAcerto(a, d, remessas), agora);
export const criterioAcerto = (d: DadosTrs, desde: string): CriterioNfDireta => ({ codigo: d.codigo, referencia: d.referencia, contato: d.contato, naturezaId: d.naturezaId, lojaId: d.lojaId, valorEsperado: d.valorEsperado ?? 0, desde });