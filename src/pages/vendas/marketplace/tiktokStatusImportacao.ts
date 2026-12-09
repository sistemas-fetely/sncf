export type CelulaTikTok = string | number | boolean | Date | null | undefined;
export type SkuStatusTikTok = { seller_sku: string; quantidade: number; qtd_devolvida: number };
export type PedidoStatusTikTok = {
  order_id: string;
  package_id: string | null;
  status: string | null;
  substatus: string | null;
  tipo_cancel_devolucao: string | null;
  skus: SkuStatusTikTok[];
  valor_pedido: number | null;
  valor_reembolsado: number | null;
  cancelado_por: string | null;
  cancel_motivo: string | null;
  criado_em: string | null;
  pago_em: string | null;
  rts_em: string | null;
  enviado_em: string | null;
  entregue_em: string | null;
  cancelado_em: string | null;
  rastreio: string | null;
  transportadora: string | null;
  status_nf: string | null;
};
export type PlanilhaStatusTikTok = { pedidos: PedidoStatusTikTok[]; linhasLidas: number; colunas: string[] };
export type LinhaPreviewStatus = PedidoStatusTikTok & {
  pedido_id: string | null;
  id_externo: string | null;
  estagio_atual: string | null;
  estado_canonico: string;
  encontrado: boolean;
  mudancas: string[];
  sugerir_cancelamento: boolean;
  erro?: string | null;
};
export type PreviewStatusTikTok = {
  ok: true;
  ja_importado: boolean;
  importacao_id?: string;
  total: number;
  casados: number;
  nao_encontrados: number;
  alterados: number;
  status?: string;
  pedidos: LinhaPreviewStatus[];
};
export type ResultadoStatusTikTok = {
  ok: true;
  ja_importado: boolean;
  importacao_id: string;
  total: number;
  casados: number;
  nao_encontrados: number;
  aplicados?: number;
  alterados?: number;
  erros?: number;
  status?: string;
  avisos?: unknown[];
};

export const COLUNAS_STATUS_TIKTOK = [
  'Order ID', 'Package ID', 'Order Status', 'Order Substatus', 'Cancelation/Return Type', 'Seller SKU', 'Quantity',
  'Sku Quantity of return', 'Order Amount', 'Order Refund Amount', 'Cancel By', 'Cancel Reason', 'Created Time',
  'Paid Time', 'RTS Time', 'Shipped Time', 'Delivered Time', 'Cancelled Time', 'Tracking ID', 'Shipping Provider Name', 'Invoice Status',
] as const;

const texto = (valor: unknown): string => valor == null ? '' : String(valor).trim();
const vazio = (valor: CelulaTikTok): string | null => texto(valor) || null;
const numeroTexto = (valor: number | null): number | null => valor;

export function ehPlanilhaStatusTikTok(matriz: CelulaTikTok[][]): boolean {
  const cabecalho = (matriz[0] ?? []).map(texto);
  return ['Order ID', 'Order Status', 'Order Substatus', 'Seller SKU', 'Quantity'].every(coluna => cabecalho.includes(coluna));
}

export function lerDinheiroTikTok(valor: CelulaTikTok): number | null {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  const bruto = texto(valor);
  if (!bruto) return null;
  let s = bruto.replace(/BRL|R\$|\s/gi, '');
  const virgula = s.lastIndexOf(','); const ponto = s.lastIndexOf('.');
  if (virgula >= 0 && ponto >= 0) s = virgula > ponto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (virgula >= 0) s = s.replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Valor inválido: ${bruto}`);
  return n;
}

/** Layout Seller Center: MM/DD/YYYY, 12 horas, relógio de Brasília (sem conversão pelo fuso da máquina). */
export function lerDataTikTok(valor: CelulaTikTok): string | null {
  const s = texto(valor);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)$/i);
  if (!m) throw new Error(`Data inválida no relatório TikTok: ${s}`);
  const [, mm, dd, yyyy, hh, mi, ss = '0', ampm] = m;
  const mes = +mm; const dia = +dd; const ano = +yyyy; const hora12 = +hh;
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hora12 < 1 || hora12 > 12 || +mi > 59 || +ss > 59) throw new Error(`Data inválida no relatório TikTok: ${s}`);
  const hora = (hora12 % 12) + (/PM/i.test(ampm) ? 12 : 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ano}-${pad(mes)}-${pad(dia)}T${pad(hora)}:${pad(+mi)}:${pad(+ss)}-03:00`;
}

export function lerPlanilhaStatusTikTok(matriz: CelulaTikTok[][]): PlanilhaStatusTikTok {
  const colunas = (matriz[0] ?? []).map(texto);
  const faltantes = COLUNAS_STATUS_TIKTOK.filter(coluna => !colunas.includes(coluna));
  if (faltantes.length) throw new Error(`Colunas faltantes na aba OrderSKUList: ${faltantes.join(', ')}`);
  const indice = Object.fromEntries(colunas.map((coluna, i) => [coluna, i]));
  const pedidos = new Map<string, {
    dados: PedidoStatusTikTok;
    skus: Map<string, SkuStatusTikTok>;
    rastreios: Set<string>;
    valores: number[];
    reembolsos: number[];
  }>();
  let linhasLidas = 0;

  // A linha 2 descreve as colunas e nunca é dado. Uma linha por SKU; o envio ao banco é por Order ID.
  for (const linha of matriz.slice(2)) {
    const get = (coluna: string): CelulaTikTok => linha[indice[coluna]];
    const orderId = texto(get('Order ID'));
    if (!orderId && !linha.some(valor => texto(valor))) continue;
    if (!orderId) throw new Error('Há linha de SKU sem Order ID.');
    linhasLidas++;
    let atual = pedidos.get(orderId);
    if (!atual) {
      atual = {
        dados: {
          order_id: orderId, package_id: vazio(get('Package ID')), status: vazio(get('Order Status')), substatus: vazio(get('Order Substatus')),
          tipo_cancel_devolucao: vazio(get('Cancelation/Return Type')), skus: [], valor_pedido: null, valor_reembolsado: null,
          cancelado_por: vazio(get('Cancel By')), cancel_motivo: vazio(get('Cancel Reason')), criado_em: lerDataTikTok(get('Created Time')),
          pago_em: lerDataTikTok(get('Paid Time')), rts_em: lerDataTikTok(get('RTS Time')), enviado_em: lerDataTikTok(get('Shipped Time')),
          entregue_em: lerDataTikTok(get('Delivered Time')), cancelado_em: lerDataTikTok(get('Cancelled Time')),
          rastreio: null, transportadora: vazio(get('Shipping Provider Name')), status_nf: vazio(get('Invoice Status')),
        },
        skus: new Map(), rastreios: new Set(), valores: [], reembolsos: [],
      };
      pedidos.set(orderId, atual);
    }
    const sku = texto(get('Seller SKU'));
    const quantidade = lerDinheiroTikTok(get('Quantity')) ?? 0;
    const qtdDevolvida = lerDinheiroTikTok(get('Sku Quantity of return')) ?? 0;
    const skuAtual = atual.skus.get(sku) ?? { seller_sku: sku, quantidade: 0, qtd_devolvida: 0 };
    skuAtual.quantidade += quantidade; skuAtual.qtd_devolvida += qtdDevolvida;
    atual.skus.set(sku, skuAtual);
    const rastreio = texto(get('Tracking ID')); if (rastreio) atual.rastreios.add(rastreio);
    const valor = lerDinheiroTikTok(get('Order Amount')); if (valor != null) atual.valores.push(valor);
    const reembolso = lerDinheiroTikTok(get('Order Refund Amount')); if (reembolso != null) atual.reembolsos.push(reembolso);
  }
  if (!pedidos.size) throw new Error('Nenhum pedido encontrado a partir da linha 3 da aba OrderSKUList.');

  const resultado = [...pedidos.values()].map(({ dados, skus, rastreios, valores, reembolsos }) => {
    if (rastreios.size > 1) throw new Error(`O pedido ${dados.order_id} tem mais de um Tracking ID; importe um pacote por vez para não atribuir rastreio errado.`);
    return {
      ...dados,
      skus: [...skus.values()],
      rastreio: [...rastreios][0] ?? null,
      valor_pedido: numeroTexto(valores.length ? Math.max(...valores) : null),
      valor_reembolsado: numeroTexto(reembolsos.length ? Math.max(...reembolsos) : null),
    };
  });
  return { pedidos: resultado, linhasLidas, colunas: colunas.filter(Boolean) };
}

export function chamadaStatusTikTok(acao: 'preview' | 'aplicar', arquivo: string, sha: string, pedidos: PedidoStatusTikTok[]) {
  return { rpc: acao === 'preview' ? 'fn_tiktok_status_preview' as const : 'fn_tiktok_status_aplicar' as const,
    args: { p_arquivo: arquivo, p_sha: sha, p_pedidos: pedidos } };
}

function objeto(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== 'object') throw new Error('A importação não devolveu um resultado válido.');
  const dados = valor as Record<string, unknown>;
  if (dados.ok === false) throw new Error(texto(dados.erro) || 'Não foi possível importar a planilha.');
  return dados;
}
const inteiro = (valor: unknown) => Number.isFinite(Number(valor)) ? Number(valor) : 0;

export function interpretarPreviewStatus(valor: unknown): PreviewStatusTikTok {
  const d = objeto(valor);
  return { ok: true, ja_importado: d.ja_importado === true, importacao_id: texto(d.importacao_id) || undefined,
    total: inteiro(d.total), casados: inteiro(d.casados), nao_encontrados: inteiro(d.nao_encontrados), alterados: inteiro(d.alterados),
    status: texto(d.status) || undefined, pedidos: Array.isArray(d.pedidos) ? d.pedidos as LinhaPreviewStatus[] : [] };
}

export function interpretarResultadoStatus(valor: unknown): ResultadoStatusTikTok {
  const d = objeto(valor);
  return { ok: true, ja_importado: d.ja_importado === true, importacao_id: texto(d.importacao_id),
    total: inteiro(d.total), casados: inteiro(d.casados), nao_encontrados: inteiro(d.nao_encontrados),
    aplicados: inteiro(d.aplicados), alterados: inteiro(d.alterados), erros: inteiro(d.erros), status: texto(d.status) || undefined,
    avisos: Array.isArray(d.avisos) ? d.avisos : [] };
}

export const ROTULO_ESTADO_TIKTOK: Record<string, string> = {
  em_transito: 'Em trânsito', entregue: 'Entregue', cancelado: 'Cancelado', devolucao: 'Devolução/reembolso',
  sem_efeito: 'Sem efeito', desconhecido: 'Sem de-para',
};
