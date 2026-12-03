/** Mês inicial da tela: o mais recente com corrida; sem dados, o mês atual. */
export function mesInicialCorridas(ultimaCriadaEm: string | null, agora = new Date()): string {
  const data = ultimaCriadaEm ? new Date(ultimaCriadaEm) : agora;
  if (Number.isNaN(data.getTime())) throw new Error("Data da corrida inválida.");
  const partes = new Intl.DateTimeFormat("en", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(data);
  const ano = partes.find((p) => p.type === "year")?.value;
  const mes = partes.find((p) => p.type === "month")?.value;
  if (!ano || !mes) throw new Error("Não foi possível determinar o mês da corrida.");
  return `${ano}-${mes}`;
}
