// Remessas de consignação (5917/6917) definem a filial emitente das NFs do parceiro.
export type Remessa = { numero: string | null; emitente_cnpj: string | null; itens_json: unknown };
export function ehRemessa(n: Remessa): boolean {
  return Array.isArray(n.itens_json) && n.itens_json.some(i => i && typeof i === "object" && ["5917", "6917"].includes(String((i as { cfop?: unknown }).cfop).replace(/\D/g, "")));
}
export function centroDasRemessas(remessas: Remessa[], centros: { codigo: string; cnpj_emitente: string | null }[]): string {
  const documento = remessas.find(ehRemessa)?.emitente_cnpj?.replace(/\D/g, "");
  return (documento ? centros.find(c => c.cnpj_emitente?.replace(/\D/g, "") === documento)?.codigo : null) ?? "XPM-SC";
}
