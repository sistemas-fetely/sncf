// Emissão avulsa: devolução de compra à Rocabella (NF 179043 série 2, processo D008/26).
// Reaproveita as regras do nf-direta: código do item = codigo_externo, transporte NF-e v3, conferência do read-back.
import { codigoItemBling, conferirTransporte, ESPECIE_CAIXA, type TransporteNfe } from "../_shared/nf-direta/gerar.ts";

export const CHAVE_ORIGEM = "42261110932715000136550020001790431920601609";
export const MARCADOR = "D008/26";
export const OBSERVACAO = "Devolução parcial ref. NF 179043 série 2 — itens 7, 8 e 9 (processo D008/26)";
export const DESTINATARIO = { id: 18006785764, numeroDocumento: "10932715000136" };
export const TRANSPORTE: TransporteNfe = {
  fretePorConta: 0,
  transportador: { nome: "SJB EXPRESS TRANSPORTES LTDA", numeroDocumento: "07906565000181" },
  volume: { quantidade: 162, especie: ESPECIE_CAIXA, pesoBruto: 511.3, pesoLiquido: 511.3 },
};
export const QTD = 510;
const CORES = ["PRT", "BLU", "RED", "ORG", "GRE", "CLR"];
const TAMANHOS: Array<{ t: string; base: number; valor: number }> = [
  { t: "15", base: 2124, valor: 6.96 }, { t: "20", base: 2130, valor: 8.60 }, { t: "25", base: 2136, valor: 11.11 },
];
export const ITENS = TAMANHOS.flatMap(({ t, base, valor }) => CORES.map((c, i) => {
  const cod = String(base + i).padStart(5, "0");
  return { sku: `CL-MC-BLR-${t}-${c}/${cod}`, valor };
}));
export const TOTAL_PRODUTOS = Math.round(ITENS.reduce((s, i) => s + i.valor * QTD, 0) * 100) / 100;

export type ItemResolvido = { sku: string; codigo: string; descricao: string; produtoId: number; ncm: string | null };
export function resolverItens(produtos: Array<{ sku: string; codigo_externo?: string | null; ncm?: string | null }>, bling: Map<string, { id: number; descricao: string }>): ItemResolvido[] {
  return ITENS.map(i => {
    const codigo = codigoItemBling(i.sku, produtos);
    const b = bling.get(i.sku);
    if (!b || !Number.isSafeInteger(b.id) || b.id <= 0) throw new Error(`Produto ${i.sku}: sem vínculo ativo no Bling — nada foi criado.`);
    return { sku: i.sku, codigo, descricao: b.descricao, produtoId: b.id, ncm: produtos.find(p => p.sku === i.sku)?.ncm ?? null };
  });
}
export function payloadDevolucaoCompra(x: { naturezaId: number; lojaId: number; itens: ItemResolvido[]; agora?: Date }) {
  if (!Number.isSafeInteger(x.naturezaId) || x.naturezaId <= 0 || !Number.isSafeInteger(x.lojaId) || x.lojaId <= 0) throw new Error("Natureza ou loja inválida — nada foi criado.");
  if (x.itens.length !== ITENS.length) throw new Error("Lista de itens incompleta — nada foi criado.");
  const valor = new Map(ITENS.map(i => [i.sku, i.valor]));
  return {
    tipo: 1, finalidade: 4,
    dataOperacao: new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(x.agora ?? new Date()).replace(",", ""),
    naturezaOperacao: { id: x.naturezaId }, loja: { id: x.lojaId }, contato: DESTINATARIO,
    documentoReferenciado: { modelo: "55", chaveAcesso: CHAVE_ORIGEM },
    numeroPedidoLoja: MARCADOR,
    itens: x.itens.map(i => ({ codigo: i.codigo, produto: { id: i.produtoId }, descricao: i.descricao, unidade: "UN", quantidade: QTD, valor: valor.get(i.sku), tipo: "P", origem: 1, cfop: "5202", ...(i.ncm ? { classificacaoFiscal: i.ncm } : {}) })),
    parcelas: [], transporte: TRANSPORTE, observacoes: OBSERVACAO,
  };
}
/** Campos lidos de volta que divergem do enviado (vazios incluídos). */
export function divergenciasLidas(nf: any, naturezaId: number): string[] {
  const d: string[] = [];
  const t = conferirTransporte(TRANSPORTE, nf); if (t) d.push(t);
  const vol = nf?.transporte?.volumes?.[0] ?? nf?.transporte?.volume;
  if (!vol) d.push("transporte.volume veio vazio");
  if (Number(nf?.naturezaOperacao?.id) !== naturezaId) d.push(`naturezaOperacao.id veio ${nf?.naturezaOperacao?.id ?? "vazio"}`);
  if (Number(nf?.finalidade) !== 4) d.push(`finalidade veio ${nf?.finalidade ?? "vazio"}`);
  if (String(nf?.contato?.numeroDocumento ?? "").replace(/\D/g, "") !== DESTINATARIO.numeroDocumento) d.push("destinatário divergente");
  const itens: any[] = nf?.itens ?? [];
  if (itens.length !== ITENS.length) d.push(`itens: ${itens.length} lidos, esperado ${ITENS.length}`);
  for (const i of itens) if (String(i?.cfop ?? "") !== "5202") d.push(`item ${i?.codigo}: cfop ${i?.cfop ?? "vazio"}`);
  return d;
}
