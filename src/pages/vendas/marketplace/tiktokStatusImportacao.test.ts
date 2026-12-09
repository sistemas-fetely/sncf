import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { chamadaStatusTikTok, ehPlanilhaStatusTikTok, interpretarPreviewStatus, lerDataTikTok, lerDinheiroTikTok, lerPlanilhaStatusTikTok, type CelulaTikTok } from './tiktokStatusImportacao';

const CABECALHO = [
  'Order ID', 'Package ID', 'Order Status', 'Order Substatus', 'Cancelation/Return Type', 'Seller SKU', 'Quantity',
  'Sku Quantity of return', 'Order Amount', 'Order Refund Amount', 'Cancel By', 'Cancel Reason', 'Created Time', 'Paid Time',
  'RTS Time', 'Shipped Time', 'Delivered Time', 'Cancelled Time', 'Tracking ID', 'Shipping Provider Name', 'Invoice Status',
  'CPF Number', 'CPF Name', 'Phone #', 'Recipient', 'Buyer Username', 'Shipping Information', 'Buyer Message',
];
const DESCRICAO = CABECALHO.map(() => 'descrição da coluna, não é pedido');
function linha(order: string, status: string, substatus: string, sku: string, extra: Record<string, CelulaTikTok> = {}): CelulaTikTok[] {
  const dados: Record<string, CelulaTikTok> = {
    'Order ID': order, 'Package ID': `PKG-${order}`, 'Order Status': status, 'Order Substatus': substatus,
    'Cancelation/Return Type': '', 'Seller SKU': sku, Quantity: '1', 'Sku Quantity of return': '0', 'Order Amount': 'BRL 24,90',
    'Order Refund Amount': '', 'Cancel By': '', 'Cancel Reason': '', 'Created Time': '12/09/2026 2:56:21 PM', 'Paid Time': '',
    'RTS Time': '', 'Shipped Time': '', 'Delivered Time': '', 'Cancelled Time': '', 'Tracking ID': `TRACK-${order}`,
    'Shipping Provider Name': 'J&T', 'Invoice Status': '', 'CPF Number': '123.456.789-00', 'CPF Name': 'PESSOA SIGILOSA',
    'Phone #': '11999999999', Recipient: 'DESTINATARIO SIGILOSO', 'Buyer Username': 'comprador_sigiloso',
    'Shipping Information': 'RUA SIGILOSA, 123', 'Buyer Message': 'MENSAGEM SIGILOSA', ...extra,
  };
  return CABECALHO.map(coluna => dados[coluna] ?? '');
}

describe('OrderSKUList do TikTok', () => {
  it('lê dinheiro BR e data MM/DD/YYYY 12h como horário de Brasília', () => {
    expect(lerDinheiroTikTok('BRL 1.234,56')).toBe(1234.56);
    expect(lerDinheiroTikTok('')).toBeNull();
    expect(lerDataTikTok('12/09/2026 2:56:21 PM')).toBe('2026-12-09T14:56:21-03:00');
    expect(lerDataTikTok('11/18/2026 12:05:00 AM')).toBe('2026-11-18T00:05:00-03:00');
  });

  it('ignora a linha 2, agrega dois SKUs e classifica os demais pedidos sem de-para no código', () => {
    const matriz = [CABECALHO, DESCRICAO,
      linha('TRANS', 'Enviado', 'Em trânsito', 'SKU-A', { 'Shipped Time': '12/09/2026 2:56:21 PM' }),
      linha('TRANS', 'Enviado', 'Em trânsito', 'SKU-B', { Quantity: '2' }),
      linha('DEL', 'Concluído', 'Entregue', 'SKU-A', { 'Delivered Time': '11/18/2026 8:29:00 PM' }),
      linha('CANC', 'Cancelado', 'Cancellation completed', 'SKU-A', { 'Cancel By': 'Buyer', 'Cancel Reason': 'Não quer mais' }),
      linha('DEV', 'Devolução', 'Refunded', 'SKU-A', { 'Cancelation/Return Type': 'Return', 'Order Refund Amount': 'BRL 24,90' }),
      linha('UNKNOWN', 'Enviado', 'Em trânsito', 'SKU-A'),
    ];
    expect(ehPlanilhaStatusTikTok(matriz)).toBe(true);
    const lido = lerPlanilhaStatusTikTok(matriz);
    expect(lido.linhasLidas).toBe(6); expect(lido.pedidos).toHaveLength(5);
    const trans = lido.pedidos.find(p => p.order_id === 'TRANS')!;
    expect(trans.skus).toEqual([{ seller_sku: 'SKU-A', quantidade: 1, qtd_devolvida: 0 }, { seller_sku: 'SKU-B', quantidade: 2, qtd_devolvida: 0 }]);
    expect(trans.enviado_em).toBe('2026-12-09T14:56:21-03:00');
    expect(trans.valor_pedido).toBe(24.9);
    expect(lido.pedidos.find(p => p.order_id === 'DEV')?.valor_reembolsado).toBe(24.9);
    expect(lido.pedidos.find(p => p.order_id === 'CANC')?.cancel_motivo).toBe('Não quer mais');
    expect(lido.pedidos.some(p => p.order_id === 'descrição da coluna, não é pedido')).toBe(false);
  });

  it('soma SKU repetido sem somar o valor do pedido repetido', () => {
    const lido = lerPlanilhaStatusTikTok([CABECALHO, DESCRICAO,
      linha('DOIS', 'Enviado', 'Em trânsito', 'SKU-A'),
      linha('DOIS', 'Enviado', 'Em trânsito', 'SKU-A', { Quantity: '3', 'Sku Quantity of return': '1' }),
    ]);
    expect(lido.pedidos[0].skus).toEqual([{ seller_sku: 'SKU-A', quantidade: 4, qtd_devolvida: 1 }]);
    expect(lido.pedidos[0].valor_pedido).toBe(24.9);
  });

  it('não envia nenhum dado pessoal ao payload das RPCs', () => {
    const lido = lerPlanilhaStatusTikTok([CABECALHO, DESCRICAO, linha('TRANS', 'Enviado', 'Em trânsito', 'SKU-A')]);
    const chamada = chamadaStatusTikTok('preview', 'status.xlsx', 'sha-1', lido.pedidos);
    const serializado = JSON.stringify(chamada);
    expect(chamada.rpc).toBe('fn_tiktok_status_preview');
    expect(serializado).not.toMatch(/CPF|Recipient|Phone|Buyer|Shipping Information|SIGILOS|sigiloso|11999999999|123\.456/);
    expect(Object.keys(chamada.args.p_pedidos[0]).sort()).toEqual([
      'cancel_motivo', 'cancelado_em', 'cancelado_por', 'criado_em', 'entregue_em', 'enviado_em', 'order_id', 'package_id', 'pago_em',
      'rastreio', 'rts_em', 'status', 'status_nf', 'substatus', 'tipo_cancel_devolucao', 'transportadora', 'valor_pedido', 'valor_reembolsado', 'skus',
    ].sort());
  });

  it('recusa coluna faltante e múltiplos rastreios no mesmo pedido', () => {
    expect(() => lerPlanilhaStatusTikTok([['Order ID'], ['descrição'], ['A']])).toThrow('Colunas faltantes');
    expect(() => lerPlanilhaStatusTikTok([CABECALHO, DESCRICAO,
      linha('DOIS', 'Enviado', 'Em trânsito', 'SKU-A'),
      linha('DOIS', 'Enviado', 'Em trânsito', 'SKU-B', { 'Tracking ID': 'OUTRO' }),
    ])).toThrow('mais de um Tracking ID');
  });

  it('normaliza a prévia e preserva falha funcional', () => {
    const p = interpretarPreviewStatus({ ok: true, total: 5, casados: 4, nao_encontrados: 1, alterados: 3, pedidos: [] });
    expect(p).toMatchObject({ total: 5, casados: 4, nao_encontrados: 1, alterados: 3, ja_importado: false });
    expect(() => interpretarPreviewStatus({ ok: false, erro: 'Sem permissão' })).toThrow('Sem permissão');
  });

  it('lê a planilha xlsx sintética na aba OrderSKUList com duas linhas de cabeçalho', () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([CABECALHO, DESCRICAO,
      linha('XLSX-REAL', 'Concluído', 'Entregue', 'SKU-A', { Quantity: '2', 'Delivered Time': '11/18/2026 8:29:00 PM' }),
    ]), 'OrderSKUList');
    const arquivo = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const lido = XLSX.read(arquivo, { type: 'buffer' });
    const matriz = XLSX.utils.sheet_to_json<CelulaTikTok[]>(lido.Sheets.OrderSKUList, { header: 1, raw: false, defval: '' });
    expect(ehPlanilhaStatusTikTok(matriz)).toBe(true);
    const resultado = lerPlanilhaStatusTikTok(matriz);
    expect(resultado.linhasLidas).toBe(1);
    expect(resultado.pedidos[0]).toMatchObject({ order_id: 'XLSX-REAL', entregue_em: '2026-11-18T20:29:00-03:00' });
  });
});
