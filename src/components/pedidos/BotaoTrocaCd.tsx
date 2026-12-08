import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatError } from "@/lib/format-error";
import { useTrocaCdEstado } from "./useTrocaCdEstado";

export function BotaoTrocaCd({ pedidoId, onTrocar, disabled = false, className }: {
  pedidoId: string | null | undefined;
  onTrocar: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const estadoQ = useTrocaCdEstado(pedidoId);
  if (!pedidoId) return null;

  const bloqueado = disabled || !estadoQ.data?.pode;
  const dica = disabled
    ? "Aguarde a operação atual terminar."
    : estadoQ.isPending
      ? "Verificando se o CD pode ser trocado…"
      : estadoQ.isError
        ? formatError(estadoQ.error)
        : estadoQ.data?.pode
          ? "Trocar CD"
          : estadoQ.data?.motivo_bloqueio ?? "Troca de CD indisponível.";

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={bloqueado ? 0 : -1} className="inline-flex">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={className}
              disabled={bloqueado}
              onClick={(event) => { event.stopPropagation(); onTrocar(); }}
            >
              <RotateCcw className="mr-1 h-3.5 w-3.5" />Trocar CD
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm">{dica}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
