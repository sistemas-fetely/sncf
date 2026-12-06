import { describe, expect, it } from 'vitest';
import {
  chamadaImportacaoTikTok,
  FormatoTikTokNaoReconhecidoError,
  interpretarPlanilhaTikTok,
  interpretarResultadoTikTok,
  textoAvisoTikTok,
} from './tiktokImportacao';

describe('leitura dos relatórios TikTok', () => {
  it('detecta devoluções e transforma todos os valores em texto', () => {
    const lido = interpretarPlanilhaTikTok([
      ['Return Order ID', 'Order ID', 'Return Quantity'],
      [12345678901, 98765432109, 2],
    ]);
    expect(lido.tipo).toBe('devolucoes');
    expect(lido.linhas).toEqual([{ 'Return Order ID': '12345678901', 'Order ID': '98765432109', 'Return Quantity': '2' }]);
  });

  it('exige Order ID e Package ID para reconhecer pedidos', () => {
    const lido = interpretarPlanilhaTikTok([
      ['Order ID', 'Package ID', 'Order Status'],
      ['12345678901', 'PKG-1', 'AWAITING_SHIPMENT'],
      ['', '', ''],
    ]);
    expect(lido.tipo).toBe('pedidos');
    expect(lido.linhas).toHaveLength(1);
    expect(chamadaImportacaoTikTok(lido, 'pedidos.xlsx', 'sha-pedidos')).toEqual({
      rpc: 'fn_tiktok_importar_pedidos',
      args: { p_arquivo: 'pedidos.xlsx', p_linhas: lido.linhas, p_sha: 'sha-pedidos' },
    });
  });

  it('acha o cabeçalho do financeiro Em espera na quinta linha', () => {
    const lido = interpretarPlanilhaTikTok([
      ['Aviso do relatório'], ['Gerado em'], ['Loja'], [''],
      ['Tipo de transação', 'ID do pedido/ajuste', 'Valor estimado a ser liquidado'],
      ['Pedido', 12345678901, '10,50'],
    ]);
    expect(lido.tipo).toBe('financeiro');
    expect(lido.linhas).toEqual([{ 'Tipo de transação': 'Pedido', 'ID do pedido/ajuste': '12345678901', 'Valor estimado a ser liquidado': '10,50' }]);
    expect(chamadaImportacaoTikTok(lido, 'em-espera.xlsx', 'sha-fin')).toEqual({
      rpc: 'fn_tiktok_importar_financeiro',
      args: { p_arquivo: 'em-espera.xlsx', p_fase: 'em_espera', p_linhas: lido.linhas, p_sha: 'sha-fin' },
    });
  });

  it('limita a procura do cabeçalho às dez primeiras linhas', () => {
    const matriz = Array.from({ length: 10 }, () => ['metadado']);
    matriz.push(['Return Order ID']);
    expect(() => interpretarPlanilhaTikTok(matriz)).toThrow(FormatoTikTokNaoReconhecidoError);
  });

  it('recusa formato desconhecido listando as primeiras colunas', () => {
    expect(() => interpretarPlanilhaTikTok([['Planilha', 'Qualquer', 'Sem padrão']])).toThrow('Formato não reconhecido. Colunas lidas: Planilha, Qualquer, Sem padrão');
  });
});

describe('resultado da importação TikTok', () => {
  it('normaliza os contadores e os avisos da RPC', () => {
    expect(interpretarResultadoTikTok({ ok: true, lidas: 8, novas: 5, atualizadas: 2, sem_pedido: 1, devolucoes_abertas: 3, avisos: ['Sem par'] })).toEqual({
      lidas: 8, novas: 5, atualizadas: 2, semPedido: 1, devolucoesAbertas: 3, avisos: ['Sem par'],
    });
  });

  it('financeiro sem devoluções e sem avisos mostra zeros', () => {
    expect(interpretarResultadoTikTok({ ok: true, lidas: 2, novas: 2, atualizadas: 0, sem_pedido: 0 })).toMatchObject({ devolucoesAbertas: 0, avisos: [] });
  });

  it('preserva erro funcional devolvido pela RPC', () => {
    expect(() => interpretarResultadoTikTok({ ok: false, erro: 'Arquivo inválido' })).toThrow('Arquivo inválido');
  });

  it('traduz os avisos estruturados sem esconder o identificador', () => {
    expect(textoAvisoTikTok({ tipo: 'erro_abertura', return_id: 'RET-1', erro: 'Pedido sem itens' })).toBe('Devolução RET-1 não aberta: Pedido sem itens');
  });
});
