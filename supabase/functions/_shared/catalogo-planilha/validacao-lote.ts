// Batched fiscal-format validation for the catalog sheet read (one RPC per block, never per product).
export type MudancaFiscal = Record<string, unknown> & { cod_cadastro: string; campo: string; tipo: unknown; erro: string | null; _planilha?: unknown };
type Violacao = { cod_cadastro: string; campo: string; motivo: string };
type Rpc = (itens: Record<string, Record<string, unknown>>) => Promise<{ data: unknown; error: unknown }>;

export const BLOCO_VALIDACAO = 300;

/** Validates every pending product's fiscal patch in blocks and fills tipo/erro in place (removing _planilha). */
export async function validarFiscaisEmLote(pendentes: Map<string, MudancaFiscal[]>, rpc: Rpc, verificar?: () => Promise<void>, bloco = BLOCO_VALIDACAO) {
  const cods = [...pendentes.keys()];
  const motivos = new Map<string, string[]>();
  for (let i = 0; i < cods.length; i += bloco) {
    if (i > 0) await verificar?.();
    const itens: Record<string, Record<string, unknown>> = {};
    for (const cod of cods.slice(i, i + bloco)) itens[cod] = Object.fromEntries(pendentes.get(cod)!.map(m => [m.campo, m._planilha]));
    const r = await rpc(itens);
    if (r.error) throw r.error;
    for (const v of (r.data ?? []) as Violacao[]) { const k = `${v.cod_cadastro}|${v.campo}`; motivos.set(k, [...(motivos.get(k) ?? []), v.motivo]); }
  }
  for (const [cod, lista] of pendentes) for (const m of lista) {
    delete m._planilha;
    const erro = motivos.get(`${cod}|${m.campo}`)?.join("; ") || null;
    if (erro) m.tipo = "erro";
    m.erro = erro;
  }
}
