export type ClasseNfParceiro = "devolucao" | "bonificacao" | "retorno_simbolico";
export interface EscolhaNfParceiro { stageId: string; classe: ClasseNfParceiro; centro: string; acordo: string; acerto: string; motivo: string }
export interface ItemNfParceiro { sku: string; descricao?: string | null; quantidade?: number; qtd?: number; valor_total?: number; valor_unitario?: number; saldo_antes?: number; codigo_parceiro?: string }
export interface PreviaNfParceiro { ok: boolean; itens?: ItemNfParceiro[] | number; previa?: ItemNfParceiro[]; travas?: unknown[]; travados?: unknown[]; unidades?: number; valor?: number; centro?: string; erro?: string; error?: string; porque?: string; mensagem?: string; fiscal?: string }
export function escolhaCompleta(e: EscolhaNfParceiro) {
  return Boolean(e.stageId && (e.classe === "devolucao" ? e.centro : e.classe === "bonificacao" ? e.acordo : e.acerto));
}
export function parametrosClassificacao(e: EscolhaNfParceiro, dryRun: boolean) {
  if (!escolhaCompleta(e)) throw new Error("Escolha a NF e o destino da classificação.");
  return { p_stage_id: e.stageId, p_classe: e.classe, p_acordo_id: e.classe === "bonificacao" ? e.acordo : null,
    p_acerto_id: e.classe === "retorno_simbolico" ? e.acerto : null, p_centro_destino: e.classe === "devolucao" ? e.centro : null,
    p_motivo: e.motivo.trim() || "NF do parceiro · classificação no extrato", p_dry_run: dryRun };
}
export function travasPrevia(p: PreviaNfParceiro | null | undefined): unknown[] { return [...(p?.travas ?? []), ...(p?.travados ?? [])]; }
export function podeConfirmarNf(p: PreviaNfParceiro | null | undefined) { return p?.ok === true && travasPrevia(p).length === 0; }
export function mensagemTrava(t: unknown): string {
  if (typeof t === "string") return t;
  if (!t || typeof t !== "object") return String(t);
  const r = t as Record<string, unknown>;
  return [r.sku ?? r.codigo, r.porque ?? r.erro ?? r.descricao ?? JSON.stringify(r)].filter(Boolean).join(" · ");
}
export function linhasPrevia(p: PreviaNfParceiro, resolvidos: ItemNfParceiro[]): ItemNfParceiro[] {
  const linhas = Array.isArray(p.itens) ? p.itens : p.previa ?? [];
  return resolvidos.map(i => ({ ...i, ...linhas.find(l => l.sku === i.sku) }));
}