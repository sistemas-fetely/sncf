import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ServicoCorreios } from "../../../supabase/functions/_shared/correios-entrega";
export type { ServicoCorreios };

export async function lerServicosCorreios(soAtivos = true): Promise<ServicoCorreios[]> {
  let q = (supabase as any).from("correios_servico_codigo")
    .select("servico,codigo_servico,rotulo,modo,expresso,hora_limite,ordem").order("ordem").limit(1000);
  if (soAtivos) q = q.eq("ativo", true);
  const { data, error } = await q;
  if (error) throw error;
  if (!data?.length) throw new Error("Nenhum serviço Correios cadastrado.");
  return data;
}
export function useServicosCorreios(soAtivos = true) {
  return useQuery({ queryKey: ["correios-servicos", soAtivos], queryFn: () => lerServicosCorreios(soAtivos), staleTime: 60_000 });
}
export function rotuloServico(servicos: ServicoCorreios[], modoOuServico: string | null | undefined) {
  return servicos.find((s) => s.modo === modoOuServico || s.servico === modoOuServico)?.rotulo ?? modoOuServico ?? "—";
}