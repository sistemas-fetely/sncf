import type { BlingClient } from '../_shared/bling/bling-client.ts';
import { documentoApontaParaCard, norm, type CardBase, type DocumentoRef } from './regras.ts';

type ClienteLeitura = Pick<BlingClient, 'get'>;
export type SituacaoVenda = { bling_situacao_id: number | string; nome: string | null };

const NFS_ABERTAS = [
  [1, 'pendente'], [3, 'aguardando recibo'], [4, 'rejeitada'],
  [8, 'aguardando protocolo'], [10, 'consulta situação'], [11, 'bloqueada'],
] as const;

async function paginas(client: ClienteLeitura, caminho: string) {
  const saida: Record<string, unknown>[] = [];
  for (let pagina = 1; pagina <= 100; pagina++) {
    const sep = caminho.includes('?') ? '&' : '?';
    const r = await client.get(`${caminho}${sep}limite=100&pagina=${pagina}`);
    if (!Array.isArray(r?.data)) throw new Error(`Bling não devolveu uma lista em ${caminho}.`);
    saida.push(...r.data);
    if (r.data.length < 100) return saida;
  }
  throw new Error(`Bling tem mais de 10.000 documentos em ${caminho}; leitura interrompida sem inativar cards.`);
}

function acrescentar(mapa: Map<string, DocumentoRef[]>, card: CardBase, doc: DocumentoRef) {
  const chave = String(card.bling_id);
  const atual = mapa.get(chave) ?? [];
  if (!atual.some((d) => d.origem === doc.origem && d.tipo === doc.tipo && d.rotulo === doc.rotulo)) atual.push(doc);
  mapa.set(chave, atual);
}

/** Lê pedidos e NFs abertos uma vez por chamada; qualquer falha aborta antes de escrever. */
export async function documentosAbertosBling(
  client: ClienteLeitura,
  cards: CardBase[],
  situacoes: SituacaoVenda[],
  ritmo: () => Promise<void> = () => Promise.resolve(),
): Promise<Map<string, DocumentoRef[]>> {
  const mapa = new Map<string, DocumentoRef[]>();
  const abertas = situacoes.filter((s) => !['ATENDIDO', 'CANCELADO'].includes(norm(s.nome)));
  if (!abertas.length) throw new Error('Nenhuma situação de pedido aberto encontrada; não é seguro inativar cards.');

  const params = new URLSearchParams();
  for (const s of abertas) params.append('idsSituacoes[]', String(s.bling_situacao_id));
  const pedidos = await paginas(client, `/pedidos/vendas?${params}`);
  for (const resumo of pedidos) {
    await ritmo();
    const id = String(resumo.id ?? '').trim();
    if (!id) throw new Error('Pedido aberto do Bling sem id; leitura interrompida.');
    const detalhe = (await client.get(`/pedidos/vendas/${encodeURIComponent(id)}`))?.data;
    if (!detalhe) throw new Error(`Pedido Bling ${id} não pôde ser lido.`);
    const situacao = detalhe.situacao as Record<string, unknown> | undefined;
    const nome = String(situacao?.nome ?? abertas.find((s) => String(s.bling_situacao_id) === String(situacao?.id))?.nome ?? 'aberto');
    const doc: DocumentoRef = { origem: 'Bling', tipo: 'Pedido', rotulo: `${String(detalhe.numero ?? id)} (${nome})` };
    for (const card of cards) if (documentoApontaParaCard(detalhe, card)) acrescentar(mapa, card, doc);
  }

  for (const [situacao, rotuloSituacao] of NFS_ABERTAS) {
    const nfs = await paginas(client, `/nfe?tipo=1&situacao=${situacao}`);
    for (const resumo of nfs) {
      await ritmo();
      const id = String(resumo.id ?? '').trim();
      if (!id) throw new Error(`NF ${rotuloSituacao} do Bling sem id; leitura interrompida.`);
      const detalhe = (await client.get(`/nfe/${encodeURIComponent(id)}`))?.data;
      if (!detalhe) throw new Error(`NF Bling ${id} não pôde ser lida.`);
      const doc: DocumentoRef = { origem: 'Bling', tipo: 'NF', rotulo: `${String(detalhe.numero ?? id)} (${rotuloSituacao})` };
      for (const card of cards) if (documentoApontaParaCard(detalhe, card)) acrescentar(mapa, card, doc);
    }
  }
  return mapa;
}
