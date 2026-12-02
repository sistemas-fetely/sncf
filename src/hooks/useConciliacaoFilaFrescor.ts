import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type FilaStatus = { atualizado_em: string | null; duracao_ms: number | null; origem: string | null; pendente: boolean };

let emCurso: Promise<void> | null = null;

async function chamarRefresh(forcar: boolean) {
  const { data, error } = await supabase.functions.invoke("conciliacao-fila-atualizar", { body: { forcar } });
  if (error) throw error;
  if (!data?.ok) throw new Error(typeof data?.erro === "string" ? data.erro : "Falha ao atualizar a fila da Conciliação.");
}

/** Before reading the materialized fila: if something changed since the last refresh, refresh first (one call shared by all readers). */
export function garantirFilaFresca(): Promise<void> {
  emCurso ??= (async () => {
    const { data, error } = await supabase.rpc("fn_conciliacao_fila_status" as never);
    if (error) throw error;
    if ((data as unknown as FilaStatus | null)?.pendente) await chamarRefresh(false);
  })().finally(() => { emCurso = null; });
  return emCurso;
}

export function useFilaStatus() {
  return useQuery({
    queryKey: ["conciliacao-fila-status"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_conciliacao_fila_status" as never);
      if (error) throw error;
      return data as unknown as FilaStatus;
    },
  });
}

export const CHAVES_FILA = [["conciliacao-fila"], ["conciliacao-pendencias-cadastro"], ["conciliacao-fila-status"], ["conciliacao-divergencia-celulas"]];

export function useAtualizarFilaAgora() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => chamarRefresh(true),
    onSuccess: () => Promise.all(CHAVES_FILA.map(queryKey => qc.invalidateQueries({ queryKey }))).then(() => undefined),
  });
}
