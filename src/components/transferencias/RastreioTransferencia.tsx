// Rastreio da transferência (vw_pedido_rastreio_vigente): código copiável com
// link dos Correios, serviço, situação, previsão e eventos (mais recente primeiro).
import { useQuery } from "@tanstack/react-query";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatError } from "@/lib/format-error";
import { fmtData } from "@/lib/data";

interface EventoRastreio {
  descricao?: string | null;
  detalhe?: string | null;
  dtHrCriado?: string | null;
  unidade?: { endereco?: { cidade?: string | null; uf?: string | null; estado?: string | null } | null } | null;
}

function fmtDataHora(v?: string | null) {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function RastreioTransferencia({ pedidoId, ehCorreios }: { pedidoId: string; ehCorreios: boolean }) {
  const q = useQuery({
    queryKey: ["pedido-rastreamento", pedidoId, "detalhe"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("vw_pedido_rastreio_vigente")
        .select("codigo_rastreio, servico, status_atual, entregue, previsao_entrega, eventos, criado_em")
        .eq("pedido_id", pedidoId)
        .order("criado_em", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as null | {
        codigo_rastreio: string; servico: string | null; status_atual: string | null;
        entregue: boolean | null; previsao_entrega: string | null; eventos: EventoRastreio[] | null;
      };
    },
  });

  const r = q.data;
  if (!q.isLoading && !q.isError && !r && !ehCorreios) return null;

  const eventos = (Array.isArray(r?.eventos) ? [...r!.eventos] : [])
    .sort((a, b) => Date.parse(b.dtHrCriado ?? "") - Date.parse(a.dtHrCriado ?? ""));
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(r!.codigo_rastreio);
      toast.success("Código copiado");
    } catch (e) {
      toast.error(formatError(e));
    }
  };

  return (
    <section className="space-y-2">
      <h4 className="text-sm font-medium">Rastreio</h4>
      {q.isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : q.isError ? (
        <p className="text-sm text-destructive">Falha ao carregar rastreio: {formatError(q.error)}</p>
      ) : !r ? (
        <p className="text-sm text-muted-foreground">Sem código de rastreio</p>
      ) : (
        <div className="space-y-3 rounded-md border border-border/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm">{r.codigo_rastreio}</span>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={copiar} aria-label="Copiar código de rastreio">
              <Copy className="h-3.5 w-3.5" />
            </Button>
            <a
              href={`https://rastreamento.correios.com.br/app/index.php?objeto=${encodeURIComponent(r.codigo_rastreio)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              Correios <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-sm">
            <div><div className="text-[11px] text-muted-foreground">Serviço</div>{r.servico || "—"}</div>
            <div>
              <div className="text-[11px] text-muted-foreground">Situação</div>
              {r.entregue ? <Badge variant="outline" className="border-success/60 text-success">Entregue</Badge>
                : r.status_atual || <span className="text-muted-foreground">Aguardando primeira leitura</span>}
            </div>
            <div><div className="text-[11px] text-muted-foreground">Previsão</div>{r.previsao_entrega ? fmtData(r.previsao_entrega) : "—"}</div>
          </div>
          {eventos.length > 0 && (
            <ol className="space-y-2 border-l border-border/60 pl-3">
              {eventos.map((e, i) => {
                const end = e.unidade?.endereco;
                const local = [end?.cidade, end?.uf ?? end?.estado].filter(Boolean).join("/");
                return (
                  <li key={i} className="text-sm">
                    <div>{e.descricao || "—"}</div>
                    <div className="text-[11px] text-muted-foreground">{fmtDataHora(e.dtHrCriado)}{local ? ` · ${local}` : ""}</div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
