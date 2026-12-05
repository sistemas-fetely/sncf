import type { Database } from "@/integrations/supabase/types";

export type PedidoAChegar = Database["public"]["Views"]["vw_mesa_sp_a_chegar"]["Row"] & { data_expectativa_cliente?: string | null };

export function filtrarAChegar(pedidos: PedidoAChegar[], cd: string, canal: string) {
  return pedidos.filter((p) => (!cd || p.cd_codigo === cd) && (!canal || p.canal?.toLowerCase() === canal));
}

/** Rótulo do contador da coluna "A chegar e agendados": sem agendados, só o "a chegar". */
export function rotuloContadorAChegar(agendados: number, aChegar: number) {
  if (agendados <= 0) return `${aChegar} a chegar`;
  return `${agendados} agendado${agendados === 1 ? "" : "s"} · ${aChegar} a chegar`;
}