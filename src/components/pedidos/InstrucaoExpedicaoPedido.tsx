import { AlertTriangle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { InstrucaoExpedicaoBloco } from "./InstrucaoExpedicaoBloco";
import { useInstrucaoPedido } from "@/hooks/pedidos/useInstrucaoExpedicao";
import { avisoXpmInstrucao } from "@/lib/pedidos/instrucaoJanela";
import { formatError } from "@/lib/format-error";

/** Bloco de instrução com a janela do banco (qualquer canal) e o aviso de XPM. */
export function InstrucaoExpedicaoPedido({ pedidoId, bloqueioExtra }: { pedidoId: string; bloqueioExtra?: string | null }) {
  const q = useInstrucaoPedido(pedidoId);
  if (q.isLoading) return <Skeleton className="h-10 w-full" />;
  if (q.error || !q.data) return <p className="text-sm text-destructive">Não foi possível ler a instrução para expedição: {formatError(q.error)}</p>;
  const { pedido, janela } = q.data;
  const aviso = avisoXpmInstrucao(pedido.instrucao_expedicao, janela);
  return <div className="space-y-2">
    <InstrucaoExpedicaoBloco key={pedido.id} pedido={pedido} bloqueio={bloqueioExtra ?? (janela.editavel ? null : janela.motivo ?? "Fora da janela.")} />
    {aviso && <p className="flex items-center gap-2 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium text-warning-strong"><AlertTriangle className="h-4 w-4" />{aviso}</p>}
  </div>;
}
