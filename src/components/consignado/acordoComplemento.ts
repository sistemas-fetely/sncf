export interface TituloAcordo {
  titulo_id: string; pedido_id: string; parceiro_id: string; status: string;
  numero_titulo: string | null; vencimento: string | null; valor: number | null; saldo_a_receber: number | null;
}
export function titulosAceAbertos(titulos: TituloAcordo[], pedidos: { id: string; id_externo: string | null }[], parceiroId: string) {
  const ids = new Set(pedidos.filter(p => p.id_externo?.startsWith("ACE-")).map(p => p.id));
  return titulos.filter(t => t.parceiro_id === parceiroId && t.status === "aberto" && ids.has(t.pedido_id));
}
export interface ItemNfParceiro { codigo: string | null; descricao: string | null; quantidade: number | null; valor_unitario: number | null; valor_total: number | null; ean?: string | null }
export function itensNfParceiro(itens: unknown): ItemNfParceiro[] {
  if (!Array.isArray(itens)) return [];
  return itens.filter((i): i is ItemNfParceiro => !!i && typeof i === "object");
}