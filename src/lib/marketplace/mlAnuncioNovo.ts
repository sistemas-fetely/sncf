// Regras de tela do "Anunciar em massa" (ETAPA 3 ML-PLANILHA). O servidor recalcula e recusa linha bloqueada;
// aqui só se reflete o título editado e o tipo escolhido, para o botão e o status não mentirem.
export const TITULO_MAX_ML = 60;
export { chaveFamilia, familiasPorTitulo, ordenarCores, coresAnunciadasFora } from '../../../supabase/functions/ml-anuncio-novo-gerar/familias';
export { variacoesPorFamilia, type FonteVariacao } from '../../../supabase/functions/ml-anuncio-novo-gerar/variacoes';

/** Bloqueios do servidor, trocando os de título pelo título atual e os de preço pelos tipos escolhidos. */
export function bloqueiosDaLinha(doServidor: string[], titulo: string, tipos: { slug: string; texto: string }[], precos: Record<string, number | null>): string[] {
  const out = doServidor.filter(b => !b.startsWith('título') && !b.startsWith('sem preço'));
  const t = titulo.trim();
  if (!t) out.unshift('título vazio');
  else if (t.length > TITULO_MAX_ML) out.unshift(`título com ${t.length} caracteres (máx. ${TITULO_MAX_ML})`);
  for (const tp of tipos) if (precos[tp.slug] == null) out.push(`sem preço ${tp.texto}`);
  return out;
}

export function motivoBloqueioAnuncioNovo(o: { temModelo: boolean; modeloUsado: boolean; marcados: number; marcadosBloqueados: number }): string | null {
  if (!o.temModelo) return 'Suba o modelo "Anunciar em massa" baixado no ML.';
  if (o.modeloUsado) return 'Este modelo já foi usado — baixe um novo no ML e suba de novo.';
  if (o.marcados === 0) return 'Nenhum produto marcado.';
  if (o.marcadosBloqueados > 0) return 'Há produto marcado com bloqueio.';
  return null;
}
