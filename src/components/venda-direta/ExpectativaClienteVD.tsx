import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { fmtDataIso, hojeSaoPaulo, tomExpectativa } from "@/lib/pedidos/expectativaCliente";
import { avisoFreteNaoChega, rotuloServico, tomDespacho, type DespachoAlvo } from "@/lib/pedidos/despachoAlvo";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { invalidarVendaDireta } from "./queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const TOM: Record<string, string> = { normal: "", atencao: "text-warning-strong", erro: "text-destructive-strong" };

/** Gaveta: "Cliente espera receber em" + definir/alterar/limpar (fn_vd_definir_expectativa_cliente). */
export function ExpectativaClienteVD({ pedidoId, data, estagio, cancelado, podeEditar, despacho }: {
  pedidoId: string; data?: string | null; estagio?: string | null; cancelado: boolean; podeEditar: boolean; despacho?: DespachoAlvo;
}) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(data ?? "");
  const entregue = estagio === "entregue";
  const bloqueado = cancelado || entregue || estagio === "cancelado";
  const salvar = useMutation({
    mutationFn: async (p: string | null) => {
      const { data: r, error } = await supabase.rpc("fn_vd_definir_expectativa_cliente", { p_pedido_id: pedidoId, p_data: p as string });
      if (error) throw error;
      return (r ?? {}) as DespachoAlvo;
    },
    onSuccess: async (r, p) => {
      await Promise.all([invalidarVendaDireta(qc), invalidarPedido(qc, pedidoId)]);
      setAberto(false);
      toast.success(p ? `Expectativa do cliente: ${fmtDataIso(p)}` : "Expectativa do cliente removida.");
      // VD-DESPACHAR-ATE: aviso sem bloquear, a partir do cálculo devolvido pela RPC.
      const aviso = avisoFreteNaoChega(r, p, hojeSaoPaulo());
      if (aviso) toast.warning(aviso);
    },
    onError: (e) => toast.error(rawMessage(e)),
  });
  if (!data && (!podeEditar || bloqueado)) return null;
  const tom = tomExpectativa(data, entregue);
  return (
    <div className="space-y-0.5">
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
    {data && despacho && <LinhaDespachoGaveta d={despacho} />}
    </div>
  );
}

const TOM_DESP = { normal: "text-muted-foreground", atencao: "font-medium text-warning-strong", erro: "font-medium text-destructive-strong" } as const;

/** "Despachar até dd/mm (frete SEDEX, 1 dia útil)" — menor, abaixo da expectativa. */
function LinhaDespachoGaveta({ d }: { d: DespachoAlvo }) {
  let texto: string;
  if (d.despachar_ate && d.despacho_rotulo === "separar") texto = `Separar até ${fmtDataIso(d.despachar_ate, true)}`;
  else if (d.despachar_ate) {
    const n = d.despacho_prazo_dias ?? 0;
    texto = `Despachar até ${fmtDataIso(d.despachar_ate, true)} (frete ${rotuloServico(d.despacho_servico)}, ${n} dia${n === 1 ? " útil" : "s úteis"})`;
  } else if (d.despacho_motivo_sem_data) texto = "Sem prazo do frete contratado para calcular o despacho";
  else return null;
  return <p className={cn("pl-6 text-xs", TOM_DESP[d.despachar_ate ? tomDespacho(d) : "normal"])}>{texto}</p>;
}

