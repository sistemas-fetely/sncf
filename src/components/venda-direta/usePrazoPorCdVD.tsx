import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { cn } from "@/lib/utils";
import type { LinhaGaveta } from "./GavetaPedidoVD";

const MODOS_CORREIOS = ["sedex", "pac", "sedex10", "sedex12", "sedex_hoje"];
export type PrazoCd = { data: string | null; erro: string | null };
export type PrazoPorCd = Record<"SITE-SP" | "XPM-SC", PrazoCd>;

const curta = (d: string) => {
  const dt = new Date(`${d}T12:00:00Z`);
  const dia = dt.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "short" }).replace(".", "");
  return `${dia}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

/** Data de entrega recalculada na hora para cada CD, só no Escolher CD com frete Correios. */
export function usePrazoPorCdVD(pedido: LinhaGaveta, escolhendo = true) {
  const ee = (pedido.endereco_entrega ?? {}) as Record<string, any>;
  const modo = String(ee.frete?.modo ?? "");
  const cep = String(ee.cep ?? "").replace(/\D/g, "");
  const ativo = escolhendo && cep.length === 8 && MODOS_CORREIOS.includes(modo);
  const q = useQuery({
    queryKey: ["vd-prazo-por-cd", pedido.id, cep, modo], enabled: ativo, staleTime: 10 * 60_000,
    queryFn: async (): Promise<PrazoPorCd> => {
      const [serv, cds] = await Promise.all([
        supabase.from("correios_servico_codigo" as never).select("codigo_servico,expresso").eq("modo", modo).eq("ativo", true).maybeSingle(),
        supabase.from("centro_distribuicao" as never).select("codigo,cep").in("codigo", ["SITE-SP", "XPM-SC"]),
      ]);
      if (serv.error) throw serv.error;
      if (cds.error) throw cds.error;
      const s = serv.data as unknown as { codigo_servico: string; expresso: boolean } | null;
      if (!s) throw new Error("Serviço Correios do frete não cadastrado");
      const lista = (cds.data ?? []) as unknown as { codigo: string; cep: string | null }[];
      const cotar = async (codigo: "SITE-SP" | "XPM-SC"): Promise<PrazoCd> => {
        if (codigo === "XPM-SC" && s.expresso) return { data: null, erro: "SC não faz expresso" };
        try {
          const cepO = String(lista.find((c) => c.codigo === codigo)?.cep ?? "").replace(/\D/g, "");
          const { data, error } = await supabase.functions.invoke("correios-cotar", {
            body: { cep_origem: cepO, centro_codigo: codigo, cep_destino: cep, peso_g: 300, servicos: [s.codigo_servico] },
          });
          if (error) throw error;
          if (!data?.ok) throw new Error(data?.erro ?? "Cotação indisponível");
          const c = (data.cotacoes ?? [])[0];
          return c?.data_prevista ? { data: c.data_prevista, erro: null } : { data: null, erro: c?.erro ? "prazo indisponível" : "sem prazo" };
        } catch (e) { return { data: null, erro: rawMessage(e).slice(0, 60) }; }
      };
      const [sp, sc] = await Promise.all([cotar("SITE-SP"), cotar("XPM-SC")]);
      return { "SITE-SP": sp, "XPM-SC": sc };
    },
  });
  return { ativo, ...q, expectativa: ativo ? pedido.data_expectativa_cliente ?? null : null };
}

export function PrazoCdVD({ prazo, expectativa, carregando }: { prazo?: PrazoCd; expectativa: string | null; carregando: boolean }) {
  if (carregando) return <span className="block text-[11px] text-muted-foreground">calculando prazo…</span>;
  if (!prazo) return null;
  if (!prazo.data) return <span className="block text-[11px] text-muted-foreground">{prazo.erro ?? "sem prazo"}</span>;
  const atende = !expectativa || prazo.data <= expectativa;
  return <span className={cn("block text-[11px]", expectativa ? atende ? "text-success-strong" : "text-destructive" : "text-muted-foreground")}>
    chega {curta(prazo.data)}{expectativa && !atende ? " · não atende a expectativa" : ""}
  </span>;
}

export function ExpectativaLinhaVD({ data }: { data: string | null }) {
  return data ? <p className="text-[11px] text-muted-foreground">Cliente espera: {curta(data)}</p> : null;
}
