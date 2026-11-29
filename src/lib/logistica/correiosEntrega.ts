export * from "../../../supabase/functions/_shared/correios-entrega";
import { relogioSP, somarDias } from "../../../supabase/functions/_shared/correios-entrega";

export function entregaPrevista(data: string | null | undefined, agora = new Date()) {
  if (!data) return null;
  const hoje = relogioSP(agora).data;
  if (data === hoje) return "Entrega prevista: hoje";
  if (data === somarDias(hoje, 1)) return "Entrega prevista: amanhã";
  const d = new Date(`${data}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const dia = d.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short" }).replace(".", "");
  return `Entrega prevista: ${dia}, ${data.slice(8, 10)}/${data.slice(5, 7)}`;
}