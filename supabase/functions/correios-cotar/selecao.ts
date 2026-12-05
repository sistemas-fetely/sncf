export type ServicoDim = { codigo_servico: string; rotulo?: string | null; oferece_venda?: boolean | null };

/** Sales quotes use only services with `oferece_venda`; an explicit request for one outside the sale fails loud. */
export function servicosDaVenda<T extends ServicoDim>(dimensao: T[], pedidos: unknown): { ok: true; codigos: string[] } | { ok: false; erro: string } {
  if (pedidos === undefined) return { ok: true, codigos: dimensao.filter(s => s.oferece_venda !== false).map(s => s.codigo_servico) };
  if (!Array.isArray(pedidos) || pedidos.length === 0 || pedidos.some(s => typeof s !== "string" || !/^\d{5}$/.test(s))) {
    return { ok: false, erro: "servicos deve ser lista de códigos com 5 dígitos" };
  }
  const fora = dimensao.find(s => s.oferece_venda === false && pedidos.includes(s.codigo_servico));
  if (fora) return { ok: false, erro: `Serviço ${fora.rotulo ?? fora.codigo_servico} não é oferecido na venda` };
  return { ok: true, codigos: pedidos as string[] };
}
