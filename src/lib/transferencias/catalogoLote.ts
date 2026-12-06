/** Regras puras do modo "Catálogo" da Nova transferência e da lista única de itens. */
export interface ItemTransferencia { sku: string; nome?: string; quantidade: number }

export type RegraLote =
  | { tipo: "fixa"; x: number }
  | { tipo: "inners"; x: number }
  | { tipo: "saldo" }
  | { tipo: "teto" };

export interface LinhaLote {
  sku: string;
  inner_kits: number | null;
  disp_origem: number | null;
  /** Só existem com destino SITE-SP e régua aplicada (vw_reposicao_sp). */
  teto?: number | null;
  disp_destino_regua?: number | null;
  em_transito?: number | null;
}

/** Motivo para a regra "completar até o teto" ficar desabilitada; null = liberada. */
export function motivoTetoIndisponivel(destino: string | null | undefined, linhas: LinhaLote[]): string | null {
  if (destino !== "SITE-SP") return "Só para destino Site SP";
  if (!linhas.some((l) => l.teto != null)) return "Nenhum produto filtrado tem mín/teto";
  return null;
}

export function qtdPelaRegra(l: LinhaLote, r: RegraLote): number {
  const pos = (n: number) => Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  switch (r.tipo) {
    case "fixa": return pos(r.x);
    case "inners": return pos(r.x * (l.inner_kits && l.inner_kits > 0 ? l.inner_kits : 1));
    case "saldo": return pos(l.disp_origem ?? 0);
    case "teto":
      if (l.teto == null) return 0;
      return pos(l.teto - (l.disp_destino_regua ?? 0) - (l.em_transito ?? 0));
  }
}

/** Aplica a regra; em Física corta no saldo da origem e conta os SKUs cortados. */
export function aplicarLote(linhas: LinhaLote[], regra: RegraLote, fisica: boolean): { qtds: Record<string, number>; cortados: number } {
  const qtds: Record<string, number> = {};
  let cortados = 0;
  for (const l of linhas) {
    let q = qtdPelaRegra(l, regra);
    if (fisica) {
      const saldo = Math.max(0, l.disp_origem ?? 0);
      if (q > saldo) { q = saldo; cortados++; }
    }
    qtds[l.sku] = q;
  }
  return { qtds, cortados };
}

/** Junta novos itens à lista: SKU repetido troca a quantidade (não soma); novo entra no fim. */
export function mesclarItens<T extends ItemTransferencia>(atuais: T[], novos: T[]): { itens: T[]; novos: number; atualizados: number } {
  const itens = atuais.filter((i) => i.sku?.trim());
  const pos = new Map(itens.map((i, k) => [i.sku.trim(), k]));
  let n = 0, a = 0;
  for (const novo of novos) {
    const sku = novo.sku?.trim();
    if (!sku || !(novo.quantidade > 0)) continue;
    const k = pos.get(sku);
    if (k != null) { itens[k] = { ...itens[k], quantidade: novo.quantidade, nome: novo.nome || itens[k].nome }; a++; }
    else { pos.set(sku, itens.length); itens.push({ ...novo, sku }); n++; }
  }
  return { itens, novos: n, atualizados: a };
}

export function textoMescla(r: { novos: number; atualizados: number }): string {
  const p: string[] = [];
  if (r.novos) p.push(`${r.novos} ${r.novos === 1 ? "novo" : "novos"}`);
  if (r.atualizados) p.push(`${r.atualizados} ${r.atualizados === 1 ? "atualizado" : "atualizados"}`);
  return p.length ? `Itens na transferência: ${p.join(" · ")}` : "Nenhum item com quantidade";
}
