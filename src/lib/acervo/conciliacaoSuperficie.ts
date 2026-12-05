// Conciliação de Cadastro — cada vista com UMA pergunta (28/11/2026).
// A superfície de cada regra vem de `divergencia_regra.superficie`
// (dimensão `divergencia_superficie_dim`); aqui só agrupamos e filtramos.

/** Canais da dimensão que têm ao menos uma regra na superfície pedida. */
export function canaisDaSuperficie<T extends { slug: string }>(
  dim: T[], regras: { onde_resolver: string | null; superficie: string | null }[], superficie = "divergencias",
): T[] {
  const usados = new Set(regras.filter(r => r.superficie === superficie).map(r => r.onde_resolver));
  return dim.filter(d => usados.has(d.slug));
}
