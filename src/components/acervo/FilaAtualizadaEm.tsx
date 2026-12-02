import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatError } from "@/lib/format-error";
import { useAtualizarFilaAgora, useFilaStatus } from "@/hooks/useConciliacaoFilaFrescor";
import { cn } from "@/lib/utils";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/** "Atualizado às HH:MM" + "Atualizar agora" for the materialized Conciliação fila. */
export function FilaAtualizadaEm() {
  const status = useFilaStatus();
  const atualizar = useAtualizarFilaAgora();
  const t = status.data?.atualizado_em;
  return <div className="flex items-center gap-2">
    <span className="text-xs text-muted-foreground" title={status.data?.origem ? `Origem: ${status.data.origem}` : undefined}>
      {t ? `Atualizado às ${hora(t)}` : "Atualização desconhecida"}{status.data?.pendente ? " · mudanças pendentes" : ""}
    </span>
    <Button size="sm" variant="outline" disabled={atualizar.isPending} onClick={() => atualizar.mutate(undefined, { onError: e => toast.error(formatError(e)) })}>
      <RefreshCw className={cn("mr-2 h-4 w-4", atualizar.isPending && "animate-spin")} />Atualizar agora
    </Button>
  </div>;
}
