export const TAMANHO_LOTE_VARIANTE = 10;

export function dividirEmLotesDeVariantes<T>(itens: T[]): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += TAMANHO_LOTE_VARIANTE) {
    lotes.push(itens.slice(i, i + TAMANHO_LOTE_VARIANTE));
  }
  return lotes;
}

/** Executa os lotes em sequência e devolve as respostas na ordem dos itens originais. */
export async function processarLotesDeVariantes<T, R>(
  itens: T[],
  processar: (lote: T[]) => Promise<R>,
  aoConcluirLote?: (resultado: R, lote: number, totalLotes: number) => void,
): Promise<R[]> {
  const lotes = dividirEmLotesDeVariantes(itens);
  const respostas: R[] = [];
  for (let i = 0; i < lotes.length; i++) {
    const resposta = await processar(lotes[i]);
    respostas.push(resposta);
    aoConcluirLote?.(resposta, i + 1, lotes.length);
  }
  return respostas;
}

export type MotivoBotaoVariante =
  | "verificando_permissao"
  | "sem_permissao"
  | "sem_selecao"
  | "selecao_invalida";

export function motivoBotaoVariante(o: {
  liberado: boolean;
  carregandoPermissao: boolean;
  quantidade: number;
  todosVariante: boolean;
}): MotivoBotaoVariante | null {
  if (o.carregandoPermissao) return "verificando_permissao";
  if (!o.liberado) return "sem_permissao";
  if (o.quantidade === 0) return "sem_selecao";
  if (!o.todosVariante) return "selecao_invalida";
  return null;
}

export function contarResultadosVariantes(
  resultados: { status?: string }[],
): { ok: number; erros: number } {
  const ok = resultados.filter((r) => r.status === "ok").length;
  return { ok, erros: resultados.length - ok };
}
