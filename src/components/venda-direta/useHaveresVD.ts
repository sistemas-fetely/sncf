import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { HaverVD } from "./creditoVD";

/** Shared with the B2B cache, but mounted only for the open VD drawer/dialog. */
export function useHaveresVD(parceiroId?: string | null) {
  return useQuery({
    queryKey: ["haveres-parceiro", parceiroId],
    enabled: !!parceiroId,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async (): Promise<HaverVD[]> => {
      if (!parceiroId) throw new Error("Pedido sem cliente vinculado.");
      const { data, error } = await supabase.from("haver_cliente")
        .select("id, saldo, motivo, created_at").eq("parceiro_id", parceiroId)
        .in("status", ["disponivel", "parcial"]).gt("saldo", 0)
        .order("created_at", { ascending: true }).order("id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as HaverVD[];
    },
  });
}