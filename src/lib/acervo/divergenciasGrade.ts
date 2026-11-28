export type SistemaGrade = 'bling' | 'shopify';
export type CelulaDivergencia = {
  sku: string; cod_cadastro: string | null; nome_comercial: string | null;
  fase: string | null; colecao: string | null; campo: string; rotulo_campo: string;
  valor_destino: string | null; valor_sncf: string | null;
};
export const chaveCelula = (c: Pick<CelulaDivergencia, 'sku' | 'campo'>) => JSON.stringify([c.sku, c.campo]);
export function regraCelula(sistema: SistemaGrade, campo: string) {
  return sistema === 'shopify' ? 'shopify_cadastro_difere' :
    ['pesoBruto', 'pesoLiquido', 'altura', 'largura', 'profundidade', 'unidadeMedida'].includes(campo) ? 'bling_medidas_diferem' : 'bling_cadastro_difere';
}
// Agrupar pelo conjunto exato impede que escolher Peso em A envie Preço em A.
export function lotesCelulas(celulas: CelulaDivergencia[], sistema: SistemaGrade) {
  const porSku = new Map<string, Set<string>>();
  for (const c of celulas) { const campos = porSku.get(c.sku) ?? new Set<string>(); campos.add(c.campo); porSku.set(c.sku, campos); }
  const grupos = new Map<string, { campos: string[]; skus: string[] }>();
  for (const [sku, set] of porSku) {
    const campos = [...set].sort(); const chave = JSON.stringify(campos);
    const grupo = grupos.get(chave) ?? { campos, skus: [] }; grupo.skus.push(sku); grupos.set(chave, grupo);
  }
  const teto = sistema === 'bling' ? 20 : 50;
  return [...grupos.values()].flatMap(g => Array.from({ length: Math.ceil(g.skus.length / teto) }, (_, i) => ({ campos: g.campos, skus: g.skus.slice(i * teto, (i + 1) * teto) })));
}