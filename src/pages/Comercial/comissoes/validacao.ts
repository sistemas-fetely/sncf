/** Valores digitados em reais, sem inferir centavos nem substituir vazio por zero. */
export function valorValidacao(texto: string): number | null {
  const limpo = texto.trim();
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(limpo)) return null;
  const valor = Number(limpo.replace(',', '.'));
  return Number.isFinite(valor) ? valor : null;
}

export function erroAjusteValidacao(valor: string, motivo: string): string | null {
  if (valorValidacao(valor) === null) return 'Informe uma comissão correta maior ou igual a zero.';
  if (motivo.trim().length < 10) return 'O motivo deve ter pelo menos 10 caracteres.';
  return null;
}

export async function aprovarLoteValidacao<T>(linhas: readonly T[], aprovar: (linha: T) => Promise<void>) {
  let aprovadas = 0;
  const erros: { linha: T; erro: unknown }[] = [];
  for (const linha of linhas) {
    try { await aprovar(linha); aprovadas++; }
    catch (erro) { erros.push({ linha, erro }); }
  }
  return { aprovadas, erros };
}
