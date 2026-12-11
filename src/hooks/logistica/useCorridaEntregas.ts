import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { EntregaCorrida, MesCorrida, VeiculoMes } from "@/lib/logistica/corridaPainel";

// LALAMOVE-PAINEL-ENTREGAS: leituras fail-loud das views de transportadora por corrida.
export function useCorridaEntregas(transportadoraId: string | null, ativo = true) {
  return useQuery({
    queryKey: ["logistica", "corrida-entregas", transportadoraId],
    enabled: !!transportadoraId && ativo,
    queryFn: async (): Promise<EntregaCorrida[]> => {
      const { data, error } = await supabase.from("vw_corrida_entregas").select("*").eq("transportadora_id", transportadoraId!).limit(5000);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as EntregaCorrida[];
    },
  });
}

export function useCorridaPainel(transportadoraId: string, de: string) {
  return useQuery({
    queryKey: ["logistica", "corrida-painel", transportadoraId, de],
    queryFn: async () => {
      const [m, v] = await Promise.all([
        supabase.from("vw_corrida_painel_mes").select("*").eq("transportadora_id", transportadoraId).gte("mes", de).order("mes", { ascending: false }),
        supabase.from("vw_corrida_custo_km").select("mes,veiculo,corridas,km_total,custo_total").eq("transportadora_id", transportadoraId).gte("mes", de),
      ]);
      if (m.error) throw new Error(m.error.message);
      if (v.error) throw new Error(v.error.message);
      return { meses: (m.data ?? []) as unknown as MesCorrida[], veiculos: (v.data ?? []) as unknown as VeiculoMes[] };
    },
  });
}
