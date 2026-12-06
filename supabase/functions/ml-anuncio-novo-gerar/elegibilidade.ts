export interface Elegivel { sku: string; cod_cadastro: string; categoria_path: string; valores: Record<string, string | null> }
/** A RPC é o único critério; a leitura normal extra no reset serve só ao contador comparativo. */
export async function carregarElegiveis(
  reset: boolean,
  ler: (reset: boolean) => Promise<Elegivel[]>,
  categoriaNoModelo: (categoria: string) => boolean,
) {
  const [todos, normal] = await Promise.all([ler(reset), reset ? ler(false) : Promise.resolve(null)]);
  const elegiveis = todos.filter(p => categoriaNoModelo(p.categoria_path));
  const normalTotal = normal ? normal.filter(p => categoriaNoModelo(p.categoria_path)).length : elegiveis.length;
  // Categorias da fila sem aba no modelo, só para a tela avisar o que faltou baixar no ML.
  const semAbaMapa = new Map<string, number>();
  for (const p of todos) if (!categoriaNoModelo(p.categoria_path)) semAbaMapa.set(p.categoria_path ?? '', (semAbaMapa.get(p.categoria_path ?? '') ?? 0) + 1);
  const semAba = [...semAbaMapa].map(([categoria_path, qtd]) => ({ categoria_path, qtd })).sort((a, b) => b.qtd - a.qtd);
  return { elegiveis, normalTotal, adicionais: elegiveis.length - normalTotal, semAba };
}

export function auditoriaReset(reset: boolean, usuario: string, quando: string) {
  return { modo_reset: reset, reset_por: reset ? usuario : null, reset_em: reset ? quando : null };
}