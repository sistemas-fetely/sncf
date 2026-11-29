// F2 · Regras do gerador da planilha do ML na tela (29/11/2026). Processo único pela planilha:
// o SNCF marca células (PRICE/STATUS) e devolve a mesma planilha que o Flávio baixou do ML.
export type CampoMl = 'PRICE' | 'STATUS';
export interface CelulaMarcada { mlb: string; campo: CampoMl; valor: number | string; de: number | string | null; titulo: string | null }
export const ESTADO_ATIVO = 'Ativo';
export const ESTADO_INATIVO = 'Inativo';
export const DIAS_MAX_PLANILHA = 3;

export const chaveCelula = (mlb: string, campo: CampoMl) => `${mlb}|${campo}`;
/** Leitura com mais de 3 dias bloqueia gerar: o anúncio pode ter mudado no ML desde então. */
export function planilhaAntiga(lidoEm: string | null | undefined, agora = Date.now()): boolean {
  if (!lidoEm) return true;
  return agora - new Date(lidoEm).getTime() > DIAS_MAX_PLANILHA * 86400000;
}
/** Preço do anúncio (planilha) difere do Preço ML do SNCF? Sem preço ML = não é diferença. */
export function precoDifere(anuncio: number | null | undefined, sncf: number | null | undefined): boolean {
  return anuncio != null && sncf != null && Math.abs(Number(anuncio) - Number(sncf)) >= 0.005;
}
/** Pausar/Reativar: Ativo → Inativo e Inativo → Ativo; outro estado não tem ação. */
export function estadoAlvo(atual: string | null | undefined): string | null {
  const a = (atual ?? '').trim();
  return a === ESTADO_ATIVO ? ESTADO_INATIVO : a === ESTADO_INATIVO ? ESTADO_ATIVO : null;
}
export function resumoGeracao(alts: { status?: string }[] | null | undefined) {
  const l = alts ?? [];
  return { pedidas: l.length, confirmadas: l.filter(a => a.status === 'confirmada').length, nao_confirmadas: l.filter(a => a.status === 'nao_confirmada').length };
}
export function contarPorCampo(cels: CelulaMarcada[]) {
  return { PRICE: cels.filter(c => c.campo === 'PRICE').length, STATUS: cels.filter(c => c.campo === 'STATUS').length };
}

/** Motivo de o botão "Gerar planilha" ficar apagado (null = pode gerar). O ML aceita cada planilha baixada uma única vez. */
export function motivoBloqueioGerar(o: { temLeitura: boolean; jaUsada: boolean; antiga: boolean; semArquivo: boolean; marcadas: number; foraDaPlanilha?: number }): string | null {
  if (!o.temLeitura) return 'Leia a planilha de Anúncios do Mercado Livre primeiro.';
  if (o.jaUsada) return 'Esta planilha já foi usada — baixe uma nova no ML e leia de novo.';
  if (o.antiga) return 'Planilha antiga — baixe de novo no Mercado Livre antes de gerar.';
  if (o.semArquivo) return 'Esta leitura não guardou o arquivo original — leia a planilha de novo.';
  if ((o.foraDaPlanilha ?? 0) > 0) return 'Há anúncio marcado que não está na planilha lida.';
  if (o.marcadas === 0) return 'Nenhum anúncio marcado.';
  return null;
}
