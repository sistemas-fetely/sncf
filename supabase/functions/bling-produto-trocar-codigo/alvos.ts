export type Sentido = 'para_sku' | 'para_externo';
export type ProdutoCodigo = { cod_cadastro: string; sku: string; codigo_externo: string | null };
export type CacheCodigo = { sku: string | null; bling_produto_id: number };
export type Item = { cod_cadastro: string; bling_produto_id: number | null; de: string | null; para: string; resultado: string; mensagem: string | null };

/** Seleção pura: preserva o contorno para_sku e permite desfazê-lo sem usar cadastro como código externo. */
export function selecionarAlvos(prods: ProdutoCodigo[], cache: CacheCodigo[], sentido: Sentido, cods: string[] | null = null) {
  const porCodigo = new Map<string, number[]>();
  for (const c of cache) {
    if (!c.sku) continue;
    porCodigo.set(c.sku, [...(porCodigo.get(c.sku) ?? []), Number(c.bling_produto_id)]);
  }
  const itens: Item[] = [];
  const alvos: { cod: string; de: string; para: string; id: number }[] = [];
  const filtro = cods ? new Set(cods) : null;
  for (const p of [...prods].sort((a, b) => a.cod_cadastro.localeCompare(b.cod_cadastro))) {
    const cod = String(p.cod_cadastro ?? '').trim(), sku = String(p.sku ?? '').trim();
    const externo = String(p.codigo_externo ?? '').trim();
    const de = sentido === 'para_sku' ? cod : sku;
    const para = sentido === 'para_sku' ? sku : externo;
    if (!cod || !sku || !para || de === para || (filtro && !filtro.has(cod))) continue;
    const ids = porCodigo.get(de);
    if (!ids?.length) continue;
    if (porCodigo.has(para)) {
      itens.push({ cod_cadastro: cod, bling_produto_id: ids[0], de, para, resultado: 'pulado', mensagem: 'ja_existe_produto_com_sku' });
      continue;
    }
    for (const id of ids) alvos.push({ cod, de, para, id });
  }
  return { alvos, itens };
}