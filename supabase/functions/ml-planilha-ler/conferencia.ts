// F2 · Conferência das gerações na leitura seguinte (29/11/2026): cada alteração pedida ao ML vira
// `confirmada` (valor lido = valor pedido) ou `nao_confirmada` (diferente ou anúncio ausente da planilha).
export interface AltRegistro { mlb: string; campo: "PRICE" | "STATUS"; valor: number | string; de?: string | null; status: string; valor_lido?: string | number | null }
export interface LinhaLida { mlb: string; preco: number | null; estado: string | null }

export function conferirAlteracoes(alts: AltRegistro[], lidas: Map<string, LinhaLida>): AltRegistro[] {
  return alts.map((a) => {
    const l = lidas.get(a.mlb);
    const lido = !l ? null : a.campo === "PRICE" ? l.preco : l.estado;
    const ok = lido != null && (a.campo === "PRICE" ? Math.abs(Number(lido) - Number(a.valor)) < 0.005 : String(lido).trim() === String(a.valor).trim());
    return { ...a, valor_lido: lido, status: ok ? "confirmada" : "nao_confirmada" };
  });
}
