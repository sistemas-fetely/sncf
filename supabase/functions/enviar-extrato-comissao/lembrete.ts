export type EstadoLembrete = { fase: string; prazo: string | null; ultimo_lembrete_em: string | null; enviado_em?: string | null };
export function validadeLinkLembrete(expiraEm: string, agora = new Date()): string {
  const original = Date.parse(expiraEm);
  if (!Number.isFinite(original)) throw new Error("Validade do link do portal inválida.");
  return new Date(Math.max(original, agora.getTime() + 15 * 86400000)).toISOString();
}
export function podeLembrar(e: EstadoLembrete, agora = new Date()): boolean {
  const hoje = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
  if (e.fase !== "aguardando_documento" || !e.prazo || e.prazo >= hoje) return false;
  const envios = [e.ultimo_lembrete_em, e.enviado_em].filter((v): v is string => !!v).map(v => Date.parse(v));
  if (envios.some(v => !Number.isFinite(v))) return false;
  return !envios.length || agora.getTime() - Math.max(...envios) >= 7 * 86400000;
}