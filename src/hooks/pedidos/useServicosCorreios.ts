import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ServicoCorreios } from "../../../supabase/functions/_shared/correios-entrega";
export type { ServicoCorreios };
export type ServicoCorreiosOperacao = ServicoCorreios & { aviso_operacao?: string | null; oferece_venda?: boolean };

/** `soVenda` keeps only services offered in sales quotes (`oferece_venda`); label-only screens read all. */
export type OpcoesServicos = { soAtivos?: boolean; soVenda?: boolean };
const opcoes = (o: boolean | OpcoesServicos = true): Required<OpcoesServicos> =>
  typeof o === "boolean" ? { soAtivos: o, soVenda: false } : { soAtivos: o.soAtivos ?? true, soVenda: o.soVenda ?? false };

export async function lerServicosCorreios(o: boolean | OpcoesServicos = true): Promise<ServicoCorreiosOperacao[]> {
  const { soAtivos, soVenda } = opcoes(o);
  let q = (supabase as any).from("correios_servico_codigo")
    .select("servico,codigo_servico,rotulo,modo,expresso,hora_limite,ordem,oferece_venda,aviso_operacao").order("ordem").limit(1000);
  if (soAtivos) q = q.eq("ativo", true);
  if (soVenda) q = q.eq("oferece_venda", true);
  const { data, error } = await q;
  if (error) throw error;
  if (!data?.length) throw new Error("Nenhum serviço Correios cadastrado.");
  return data;
}
export function useServicosCorreios(o: boolean | OpcoesServicos = true) {
  const r = opcoes(o);
  return useQuery({ queryKey: ["correios-servicos", r.soAtivos, r.soVenda], queryFn: () => lerServicosCorreios(r), staleTime: 60_000 });
}
export function rotuloServico(servicos: ServicoCorreios[], modoOuServico: string | null | undefined) {
  return servicos.find((s) => s.modo === modoOuServico || s.servico === modoOuServico)?.rotulo ?? modoOuServico ?? "—";
}
