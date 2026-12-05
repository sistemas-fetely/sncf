import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { fmtDataIso, tomExpectativa } from "@/lib/pedidos/expectativaCliente";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { invalidarVendaDireta } from "./queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const TOM: Record<string, string> = { normal: "", atencao: "text-warning-strong", erro: "text-destructive-strong" };

/** Gaveta: "Cliente espera receber em" + definir/alterar/limpar (fn_vd_definir_expectativa_cliente). */
export function ExpectativaClienteVD({ pedidoId, data, estagio, cancelado, podeEditar }: {
  pedidoId: string; data?: string | null; estagio?: string | null; cancelado: boolean; podeEditar: boolean;
}) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(data ?? "");
  const entregue = estagio === "entregue";
  const bloqueado = cancelado || entregue || estagio === "cancelado";
  const salvar = useMutation({
    mutationFn: async (p: string | null) => {
      const { error } = await supabase.rpc("fn_vd_definir_expectativa_cliente", { p_pedido_id: pedidoId, p_data: p as string });
      if (error) throw error;
    },
    onSuccess: async (_d, p) => {
      await Promise.all([invalidarVendaDireta(qc), invalidarPedido(qc, pedidoId)]);
      setAberto(false);
      toast.success(p ? `Expectativa do cliente: ${fmtDataIso(p)}` : "Expectativa do cliente removida.");
    },
    onError: (e) => toast.error(rawMessage(e)),
  });
  if (!data && (!podeEditar || bloqueado)) return null;
  const tom = tomExpectativa(data, entregue);
  return (
    <div className="flex items-center gap-2 text-sm">
      <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className={cn(tom && TOM[tom], tom && tom !== "normal" && "font-medium")}>
        {data ? <>Cliente espera receber em <span className="tabular-nums">{fmtDataIso(data)}</span></> : <span className="text-muted-foreground">Sem expectativa do cliente</span>}
      </span>
      {podeEditar && !bloqueado && (
        <Popover open={aberto} onOpenChange={(v) => { setAberto(v); if (v) setValor(data ?? ""); }}>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Definir expectativa do cliente"><Pencil className="h-3.5 w-3.5" /></Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-3" align="start">
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Cliente espera receber em</span>
              <Input type="date" value={valor} onChange={(e) => setValor(e.target.value)} disabled={salvar.isPending} />
            </label>
            <p className="text-xs text-muted-foreground">Só informativo: não muda o prazo calculado.</p>
            <div className="flex justify-between gap-2">
              <Button size="sm" variant="ghost" disabled={salvar.isPending || !data} onClick={() => salvar.mutate(null)}>Limpar</Button>
              <Button size="sm" disabled={salvar.isPending || !valor || valor === data} onClick={() => salvar.mutate(valor)}>Salvar</Button>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** Lista: linha extra "espera dd/mm" na coluna Data / Idade. */
export function LinhaExpectativaVD({ data, estagio }: { data?: string | null; estagio?: string | null }) {
  if (!data) return null;
  const tom = tomExpectativa(data, estagio === "entregue");
  return <div className={cn("text-xs text-muted-foreground", tom && tom !== "normal" && cn("font-medium", TOM[tom]))}>espera {fmtDataIso(data, true)}</div>;
}
