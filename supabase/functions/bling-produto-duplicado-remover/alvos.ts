export type Produto = { cod_cadastro: string; sku: string; codigo_externo: string | null };
export type Card = { sku: string | null; bling_produto_id: number };
export type Alvo = { cod_cadastro: string; bling_produto_id: number; codigo: string };

/** Só o card de SKU interno com outro card de código externo é duplicado. */
export function selecionarAlvos(produtos: Produto[], cache: Card[], cods: string[] | null = null): Alvo[] {
  const porCodigo = new Map<string, number[]>();
  for (const card of cache) {
    if (!card.sku) continue;
    porCodigo.set(card.sku, [...(porCodigo.get(card.sku) ?? []), card.bling_produto_id]);
  }
  const filtro = cods ? new Set(cods) : null;
  const vistos = new Set<number>();
  const alvos: Alvo[] = [];
  for (const p of [...produtos].sort((a, b) => a.cod_cadastro.localeCompare(b.cod_cadastro))) {
    if (!p.sku || !p.codigo_externo || p.sku === p.codigo_externo || (filtro && !filtro.has(p.cod_cadastro))) continue;
    const pares = porCodigo.get(p.codigo_externo) ?? [];
    for (const id of porCodigo.get(p.sku) ?? []) {
      if (vistos.has(id) || !pares.some((par) => par !== id)) continue;
      vistos.add(id);
      alvos.push({ cod_cadastro: p.cod_cadastro, bling_produto_id: id, codigo: p.sku });
    }
  }
  return alvos;
}

/** Saldo ausente/inválido nunca equivale a zero. */
export function motivoSaldo(saldo: unknown, permitirSaldo = false): string | null {
  if (typeof saldo !== 'number' || !Number.isFinite(saldo)) return 'Saldo virtual total ausente ou inválido no Bling';
  if (permitirSaldo && saldo > 0) return null;
  return saldo === 0 ? null : `Saldo virtual total no Bling: ${saldo} (exige zero)`;
}