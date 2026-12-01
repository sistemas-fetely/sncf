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

export function tituloPodeAbaterComAcordo(titulo: Pick<TituloAcordo, "status" | "saldo_a_receber">) {
  return titulo.status === "aberto" && Number(titulo.saldo_a_receber ?? 0) > 0;
}

export function validarQuitacaoAcordo(valor: number, saldoTitulo: number, tetoDisponivel: number) {
  const centavos = Math.round(valor * 100);
  if (!Number.isFinite(valor) || centavos <= 0) return "Informe um valor maior que zero.";
  if (centavos > Math.round(saldoTitulo * 100)) return "O valor não pode ser maior que o saldo do título.";
  if (centavos > Math.round(tetoDisponivel * 100)) return "O valor não pode ser maior que o teto disponível do acordo.";
  return null;
}

export function podeAbaterLancamento(lancamento: Pick<LancamentoAcordoRegra, "tipo" | "status">) {
  return lancamento.tipo === "dinheiro" && lancamento.status === "lancado";
}

export function podeCancelarLancamento(lancamento: Pick<LancamentoAcordoRegra, "status">) {
  return lancamento.status === "lancado";
}

export function lancamentoSemTitulo(lancamento: Pick<LancamentoAcordoRegra, "tipo" | "status">) {
  return lancamento.tipo === "produto" && lancamento.status === "efetivado";
}

interface LancamentoAcordoRegra { tipo: string; status: string }
