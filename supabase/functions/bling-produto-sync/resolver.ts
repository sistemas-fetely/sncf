type Consulta = (endpoint: string) => Promise<any>;
export function codigosBling(fonte: { sku: string; codigo_externo?: unknown; cod_cadastro?: unknown }): string[] {
  return [...new Set([fonte.codigo_externo, fonte.sku, fonte.cod_cadastro]
    .filter((codigo) => codigo != null && String(codigo).trim() !== "").map(String))];
}
export function erro404(e: unknown): boolean { return typeof e === "object" && e !== null && "status" in e && e.status === 404; }
export async function resolverProduto(codigos: readonly string[], idCache: unknown, idOriginal: unknown, get: Consulta) {
  const candidatos = [...new Set([idOriginal, idCache].filter((id) => id != null && String(id) !== "").map(String))];
  let detalhe: Record<string, any> | null = null;
  let fonte = "codigo_exato";
  for (const id of candidatos) {
    try {
      const d = (await get(`/produtos/${encodeURIComponent(id)}`))?.data;
      if (!d?.id) throw new Error("Bling retornou detalhe vazio.");
      if (!codigos.includes(String(d.codigo ?? ""))) continue;
      detalhe = d; fonte = idOriginal != null && id === String(idOriginal) ? "canonico" : "bling_produtos_cache"; break;
    } catch (e) { if (!erro404(e)) throw e; }
  }
  if (!detalhe) {
    for (const codigo of codigos) {
      const lista = (await get(`/produtos?codigos[]=${encodeURIComponent(codigo)}`))?.data;
      if (!Array.isArray(lista)) throw new Error("Bling retornou lista de produtos inválida.");
      const exatos = lista.filter((d) => String(d.codigo ?? "") === codigo);
      if (exatos.length > 1) throw new Error(`Bling retornou mais de um produto com código ${codigo}.`);
      if (exatos[0]?.id) {
        try { detalhe = (await get(`/produtos/${encodeURIComponent(exatos[0].id)}`))?.data ?? null; }
        catch (e) { if (!erro404(e)) throw e; }
        if (detalhe && (!detalhe.id || String(detalhe.codigo ?? "") !== codigo)) throw new Error(`Bling retornou código diferente de ${codigo}.`);
        if (detalhe) break;
      }
    }
  }
  const id = detalhe?.id == null ? null : String(detalhe.id);
  return { detalhe, bling_id: id, resolucao: { fonte: id ? fonte : "sem_vinculo", id_cache: idCache ?? null, id_original: idOriginal ?? null, id_resolvido: id,
    codigo_usado: detalhe ? String(detalhe.codigo) : null, id_desatualizado: !!idOriginal && String(idOriginal) !== id } };
}
