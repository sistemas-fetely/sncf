export type TipoRelatorioTikTok = 'devolucoes' | 'pedidos' | 'financeiro';
export type LinhaTikTok = Record<string, string>;

export type PlanilhaTikTok = {
  tipo: TipoRelatorioTikTok;
  linhas: LinhaTikTok[];
  colunas: string[];
};

export type ResultadoTikTok = {
  lidas: number;
  novas: number;
  atualizadas: number;
  semPedido: number;
  devolucoesAbertas: number;
  avisos: unknown[];
};

export class FormatoTikTokNaoReconhecidoError extends Error {
  readonly colunas: string[];

  constructor(colunas: string[]) {
    super(`Formato não reconhecido${colunas.length ? `. Colunas lidas: ${colunas.join(', ')}` : '.'}`);
    this.name = 'FormatoTikTokNaoReconhecidoError';
    this.colunas = colunas;
  }
}

function texto(valor: unknown): string {
  return valor == null ? '' : String(valor).trim();
}

function cabecalho(matriz: unknown[][], predicado: (colunas: string[]) => boolean): number {
  return matriz.slice(0, 10).findIndex(linha => predicado(linha.map(texto)));
}

/** Converte a grade já lida pelo XLSX; detecção e dados ficam testáveis sem arquivo nem rede. */
export function interpretarPlanilhaTikTok(matriz: unknown[][]): PlanilhaTikTok {
  let indice = cabecalho(matriz, colunas => colunas.includes('Return Order ID'));
  let tipo: TipoRelatorioTikTok = 'devolucoes';

  if (indice < 0) {
    indice = cabecalho(matriz, colunas => colunas.includes('Order ID') && colunas.includes('Package ID'));
    tipo = 'pedidos';
  }
  if (indice < 0) {
    indice = cabecalho(matriz, colunas => colunas.includes('ID do pedido/ajuste'));
    tipo = 'financeiro';
  }
  if (indice < 0) {
    const primeira = matriz.find(linha => linha.some(valor => texto(valor))) ?? [];
    throw new FormatoTikTokNaoReconhecidoError(primeira.map(texto).filter(Boolean).slice(0, 8));
  }

  const colunas = (matriz[indice] ?? []).map(texto);
  const linhas = matriz.slice(indice + 1)
    .filter(linha => linha.some(valor => texto(valor)))
    .map(linha => Object.fromEntries(
      colunas.map((coluna, i) => [coluna, texto(linha[i])]).filter(([coluna]) => coluna),
    ));

  return { tipo, linhas, colunas: colunas.filter(Boolean) };
}

export function chamadaImportacaoTikTok(planilha: PlanilhaTikTok, arquivo: string, sha: string) {
  const base = { p_arquivo: arquivo, p_linhas: planilha.linhas, p_sha: sha };
  if (planilha.tipo === 'devolucoes') return { rpc: 'fn_tiktok_importar_devolucoes' as const, args: base };
  if (planilha.tipo === 'pedidos') return { rpc: 'fn_tiktok_importar_pedidos' as const, args: base };
  return { rpc: 'fn_tiktok_importar_financeiro' as const, args: { ...base, p_fase: 'em_espera' } };
}

function numero(valor: unknown): number {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function interpretarResultadoTikTok(valor: unknown): ResultadoTikTok {
  if (!valor || typeof valor !== 'object') throw new Error('A importação não devolveu um resultado válido.');
  const dados = valor as Record<string, unknown>;
  if (dados.ok === false) throw new Error(texto(dados.erro) || 'Não foi possível importar o arquivo.');
  return {
    lidas: numero(dados.lidas),
    novas: numero(dados.novas),
    atualizadas: numero(dados.atualizadas),
    semPedido: numero(dados.sem_pedido),
    devolucoesAbertas: numero(dados.devolucoes_abertas),
    avisos: Array.isArray(dados.avisos) ? dados.avisos : [],
  };
}

export function textoAvisoTikTok(aviso: unknown): string {
  if (typeof aviso === 'string') return aviso;
  if (!aviso || typeof aviso !== 'object') return texto(aviso) || 'Aviso sem detalhe';
  const dados = aviso as Record<string, unknown>;
  if (dados.tipo === 'status_novo') return `Status novo na devolução ${texto(dados.return_id) || '—'}: ${texto(dados.status) || '—'}`;
  if (dados.tipo === 'erro_abertura') return `Devolução ${texto(dados.return_id) || '—'} não aberta: ${texto(dados.erro) || 'erro não informado'}`;
  return Object.entries(dados).filter(([, v]) => texto(v)).map(([k, v]) => `${k}: ${texto(v)}`).join(' · ') || 'Aviso sem detalhe';
}
