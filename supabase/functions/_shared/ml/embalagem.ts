// Embalagem do anúncio (ML e Shopee): medidas do produto arredondadas para cima, senão a referência do grupo.
export interface Medida { largura_cm: number | null; altura_cm: number | null; comprimento_cm: number | null; peso_kg: number | null }
export interface ComMedidas { largura_cm: number | null; altura_cm: number | null; profundidade_cm: number | null; peso_g: number | null; medida_ref: Medida | null }
const cima = (n: number | null | undefined) => n == null || !(Number(n) > 0) ? null : Math.ceil(Number(n));
/** Dimensões do produto arredondadas para cima; sem dimensão → medida de referência do grupo; sem nenhuma → null. */
export function embalagem(p: ComMedidas): { largura: number; altura: number; profundidade: number; peso: number } | null {
  const proprio = { largura: cima(p.largura_cm), altura: cima(p.altura_cm), profundidade: cima(p.profundidade_cm), peso: p.peso_g && p.peso_g > 0 ? Math.ceil(Number(p.peso_g)) / 1000 : null };
  if (proprio.largura && proprio.altura && proprio.profundidade && proprio.peso) return proprio as never;
  const r = p.medida_ref;
  const ref = r && { largura: cima(r.largura_cm), altura: cima(r.altura_cm), profundidade: cima(r.comprimento_cm), peso: r.peso_kg && r.peso_kg > 0 ? Math.ceil(Number(r.peso_kg) * 1000) / 1000 : null };
  return ref && ref.largura && ref.altura && ref.profundidade && ref.peso ? ref as never : null;
}

