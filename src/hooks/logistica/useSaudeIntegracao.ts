import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface SaudeIntegracao {
  sistema: string;
  transportadora_id: string | null;
  ultima_execucao_em: string | null;
  ultimo_status: string | null;
  ultimo_sucesso_em: string | null;
  falhando_desde: string | null;
  execucoes_com_erro_seguidas: number | null;
  ultimo_detalhe: string | null;
}

export const ehFalhaAutenticacao = (s: SaudeIntegracao | null | undefined) =>
  !!s?.ultimo_detalhe?.startsWith("autenticacao_recusada");

/** Saúde da integração (vw_integracao_saude) pela transportadora. */
export function useSaudeIntegracao(transportadoraId: string | null) {
  return useQuery({
    queryKey: ["integracao-saude", "transportadora", transportadoraId],
    queryFn: async (): Promise<SaudeIntegracao | null> => {
      const { data, error } = await (supabase as any)
        .from("vw_integracao_saude")
        .select("*")
        .eq("transportadora_id", transportadoraId)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as SaudeIntegracao | null;
    },
    enabled: !!transportadoraId,
    refetchInterval: 5 * 60 * 1000,
  });
}

/** Saúde da integração pelo nome do sistema. */
export function useSaudeIntegracaoSistema(sistema: string) {
  return useQuery({
    queryKey: ["integracao-saude", "sistema", sistema],
    queryFn: async (): Promise<SaudeIntegracao | null> => {
      const { data, error } = await (supabase as any)
        .from("vw_integracao_saude")
        .select("*")
        .eq("sistema", sistema)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as SaudeIntegracao | null;
    },
  });
}
