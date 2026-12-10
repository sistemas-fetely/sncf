/** DEV-REPOSICAO-GARANTIA F2: filtros da aba Garantias (lista vem pronta de vw_garantia_caso). */
export type SituacaoGarantia = "abertos" | "encerrados" | "todos";

export interface LinhaGarantiaFiltro {
  status: string; origem_id_externo: string | null; reposicao_id_externo: string | null;
  cliente_nome: string | null; passo_atual: string | null; desfecho: string | null;
}

export const garantiaAberta = (l: Pick<LinhaGarantiaFiltro, "status">) => l.status !== "encerrado";

export function filtrarGarantias<T extends LinhaGarantiaFiltro>(
  linhas: T[], f: { situacao: SituacaoGarantia; busca: string; passo: string; desfecho: string },
): T[] {
  const q = f.busca.trim().toLowerCase();
  return linhas.filter((l) =>
    (f.situacao === "todos" || (f.situacao === "abertos") === garantiaAberta(l))
    && (!q || [l.origem_id_externo, l.reposicao_id_externo, l.cliente_nome].some((v) => v?.toLowerCase().includes(q)))
    && (!f.passo || (l.passo_atual ?? "").split(" · ").includes(f.passo))
    && (!f.desfecho || l.desfecho === f.desfecho));
}

/** Passos distintos (a view junta os passos abertos com " · "). */
export const passosDasGarantias = (linhas: LinhaGarantiaFiltro[]) =>
  [...new Set(linhas.flatMap((l) => (l.passo_atual ? l.passo_atual.split(" · ") : [])))].sort();
