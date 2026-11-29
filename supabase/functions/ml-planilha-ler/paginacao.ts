// A ordenação é independente da projeção: select("*") nunca pode virar order("*").
export async function todos(sb: any, tabela: string, col: string, ordem: string, filtro?: (q: any) => any) {
  const out: any[] = [];
  for (let de = 0; ; de += 1000) {
    let q = sb.from(tabela).select(col).order(ordem).range(de, de + 999);
    if (filtro) q = filtro(q);
    const { data, error } = await q;
    if (error) throw new Error(`${tabela}: ${error.message}`);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}