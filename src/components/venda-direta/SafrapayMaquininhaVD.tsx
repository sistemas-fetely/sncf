import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CreditCard } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { rawMessage } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { agruparSafrapayVD, type LinhaSafrapayVD } from "@/lib/pedidos/safrapayMaquininhaVD";

export const QK_VD_SAFRAPAY = ["vd-maquininha-safrapay"] as const;

export function useSafrapayMaquininhaVD(pedidoId: string | null, ativo = true) {
  return useQuery({
    queryKey: [...QK_VD_SAFRAPAY, pedidoId ?? "todos"],
    enabled: ativo,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fn_vd_maquininha_safrapay_lista", pedidoId ? { p_pedido_id: pedidoId } : {});
      if (error) throw error;
      return agruparSafrapayVD((data ?? []) as LinhaSafrapayVD[]);
    },
  });
}

const dataHora = (iso: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

/** Bloco da gaveta: vendas Safrapay compatíveis (sem NSU) ou a pendência do NSU informado. */
export function SafrapayMaquininhaVD({ pedidoId }: { pedidoId: string }) {
  const qc = useQueryClient();
  const q = useSafrapayMaquininhaVD(pedidoId);
  const confirmar = useMutation({
    mutationFn: async (nsu: string) => {
      const { data, error } = await supabase.rpc("fn_vd_confirmar_com_safrapay", { p_pedido_id: pedidoId, p_nsu: nsu });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      toast.success("Pagamento confirmado com a venda Safrapay.");
      await invalidarPedido(qc, pedidoId);
    },
    onError: (e) => toast.error(rawMessage(e)),
  });
  const e = q.data?.get(pedidoId);
  if (q.isError) return <p className="text-xs text-destructive">Safrapay: {rawMessage(q.error)}</p>;
  if (!e) return null;
  return (
    <div className="space-y-2">
      {e.pendencia && (
        <p className="flex items-start gap-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs text-warning-strong">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>NSU {e.pendencia.nsu}: {e.pendencia.motivo ?? "aguardando conferência"}</span>
        </p>
      )}
      {e.sugestoes.map((s) => (
        <div key={s.nsu} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/40 bg-info/10 px-2 py-1.5 text-xs">
          <span className="flex items-center gap-1.5">
            <CreditCard className="h-3.5 w-3.5" />
            Venda Safrapay compatível: NSU {s.nsu}, {dataHora(s.data_hora)}, <span className="tabular-nums">{formatBRL(s.valor_bruto ?? 0)}</span>
          </span>
          <Button size="sm" variant="outline" disabled={confirmar.isPending} onClick={() => s.nsu && confirmar.mutate(s.nsu)}>
            Confirmar com esta venda
          </Button>
        </div>
      ))}
    </div>
  );
}
