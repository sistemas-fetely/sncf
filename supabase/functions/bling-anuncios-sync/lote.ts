// A listagem do Bling pode repetir um anúncio enquanto a importação pagina.
// O upsert por id precisa receber uma única linha por chave; a última ocorrência é a mais recente.
export type ResultadoDedupe<T> = {
  itens: T[];
  duplicadosDescartados: number;
  amostraChavesDuplicadas: string[];
};

export function deduplicarAnuncios<T extends { id?: unknown }>(itens: T[], limiteAmostra = 20): ResultadoDedupe<T> {
  const ultimas = new Map<string, T>();
  const duplicadas = new Set<string>();
  let duplicadosDescartados = 0;

  for (const item of itens) {
    const chave = String(item.id);
    if (ultimas.has(chave)) {
      duplicadosDescartados++;
      duplicadas.add(chave);
    }
    ultimas.set(chave, item);
  }

  return {
    itens: [...ultimas.values()],
    duplicadosDescartados,
    amostraChavesDuplicadas: [...duplicadas].slice(0, limiteAmostra),
  };
}
