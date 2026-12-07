export type FonteEtiqueta =
  | { tipo: "venda"; id: string }
  | { tipo: "nf_substituta"; id: string }
  | { tipo: "nf_transferencia"; id: string };

export type NfTransferenciaCandidata = {
  id: string;
  pedido_venda_id: string | null;
  bling_id: string | number | null;
  situacao: string | null;
  substituida_por_nf_id: string | null;
  anulada_por_devolucao_em: string | null;
  autorizada_em?: string | null;
};

/**
 * Transferência interna sem pedido de venda no Bling: o rastreio vem da NF.
 * Só entra pedido fora das fontes de venda, com NF autorizada, viva e com bling_id.
 * Mais de uma NF viva: vence a autorizada mais recente.
 */
export function selecionarNfTransferencia(
  pedidoIds: string[],
  pedidosComVenda: Set<string>,
  nfs: NfTransferenciaCandidata[],
): Map<string, string> {
  const alvo = new Set(pedidoIds.filter((id) => !pedidosComVenda.has(id)));
  const escolhida = new Map<string, NfTransferenciaCandidata>();
  for (const nf of nfs) {
    const pedido = nf.pedido_venda_id;
    if (!pedido || !alvo.has(pedido)) continue;
    if (nf.situacao !== "autorizada" || nf.substituida_por_nf_id || nf.anulada_por_devolucao_em) continue;
    if (nf.bling_id == null || String(nf.bling_id).trim() === "") continue;
    const atual = escolhida.get(pedido);
    if (!atual || Date.parse(nf.autorizada_em ?? "") > Date.parse(atual.autorizada_em ?? "")) escolhida.set(pedido, nf);
  }
  return new Map([...escolhida].map(([pedido, nf]) => [pedido, String(nf.bling_id)]));
}

export type DevolucaoSubstituta = {
  finalidade: string | null;
  desfecho: string | null;
};

export type RastreioNf = {
  codigo: string;
  servico: string | null;
};

type GetBling = (caminho: string) => Promise<unknown>;

export function caminhoEtiquetaVenda(blingPedidoId: string): string {
  return `/logisticas/etiquetas?formato=PDF&idsVendas[]=${encodeURIComponent(blingPedidoId)}`;
}

export function devolucaoSubstitutaElegivel(d: DevolucaoSubstituta): boolean {
  return d.finalidade === "refaturar" ||
    (d.finalidade === "devolucao" && d.desfecho === "reenvio");
}

/** Código anterior ao corte do reenvio permanece histórico e nunca é regravado. */
export function codigoHistorico(codigo: string, historicos: Set<string> | undefined): boolean {
  return historicos?.has(codigo.trim().toUpperCase()) ?? false;
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function registro(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" ? valor as Record<string, unknown> : {};
}

/**
 * A API pública não aceita idsNotasFiscais em /logisticas/etiquetas.
 * O caminho documentado é NF -> transporte.volumes -> /logisticas/objetos/{id}.
 */
export async function lerRastreiosNf(nfBlingId: string, get: GetBling): Promise<RastreioNf[]> {
  const respostaNf = registro(await get(`/nfe/${encodeURIComponent(nfBlingId)}`));
  const nf = registro(respostaNf.data);
  const transporte = registro(nf.transporte);
  const volumes = Array.isArray(transporte.volumes) ? transporte.volumes : [];
  const encontrados = new Map<string, RastreioNf>();

  for (const volumeBruto of volumes) {
    const volume = registro(volumeBruto);
    const id = volume.id;
    if (!(typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id)))) continue;

    const respostaObjeto = registro(await get(`/logisticas/objetos/${encodeURIComponent(String(id))}`));
    const objeto = registro(respostaObjeto.data);
    const rastreamento = registro(objeto.rastreamento ?? objeto.rastreio);
    const codigo = texto(rastreamento.codigo) ?? texto(rastreamento.codigoRastreio) ??
      texto(objeto.codigoRastreio) ?? texto(volume.codigoRastreamento);
    if (!codigo) continue;

    const servico = registro(objeto.servico);
    encontrados.set(codigo.toUpperCase(), {
      codigo: codigo.toUpperCase(),
      servico: texto(servico.descricao) ?? texto(servico.nome) ?? texto(objeto.servico),
    });
  }
  return [...encontrados.values()];
}
