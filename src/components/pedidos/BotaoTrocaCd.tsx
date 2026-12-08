import { ArrowLeftRight, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatError } from "@/lib/format-error";
import { useTrocaCdEstado } from "./useTrocaCdEstado";

export function BotaoTrocaCd({ pedidoId, onTrocar, disabled = false, className, variante = "botao", motivoInicial }: {
  pedidoId: string | null | undefined;
  onTrocar: () => void;
  disabled?: boolean;
  className?: string;
  variante?: "botao" | "icone";
  motivoInicial?: string | null;
}) {
  if (variante === "icone") return <BotaoTrocaCdIcone pedidoId={pedidoId} onTrocar={onTrocar} motivoInicial={motivoInicial} disabled={disabled} />;
  return <BotaoTrocaCdTexto pedidoId={pedidoId} onTrocar={onTrocar} disabled={disabled} className={className} />;
}

function BotaoTrocaCdTexto({ pedidoId, onTrocar, disabled, className }: { pedidoId?: string | null; onTrocar: () => void; disabled: boolean; className?: string }) {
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


/** Triagem local da lista; a autorização definitiva continua na RPC, sob demanda. */
export function motivoInicialTrocaCd(linha: { cancelado_em?: string | null; situacao?: string | null; estagio?: string | null; fase?: string | null }): string | null {
  const estados = [linha.situacao, linha.estagio, linha.fase];
  if (linha.cancelado_em || estados.includes("cancelado")) return "Pedido cancelado: troca de CD indisponível.";
  if (estados.some((e) => ["em_transporte", "em_transito", "entregue", "finalizado", "concluido", "encerrado"].includes(e ?? ""))) return "Pedido em trânsito ou finalizado: troca de CD indisponível.";
  return null;
}

function BotaoTrocaCdIcone({ pedidoId, onTrocar, motivoInicial, disabled }: { pedidoId?: string | null; onTrocar: () => void; motivoInicial?: string | null; disabled: boolean }) {
  const estadoQ = useTrocaCdEstado(pedidoId, false);
  const [abrindo, setAbrindo] = useState(false);
  if (!pedidoId) return null;
  const bloqueado = disabled || !!motivoInicial || estadoQ.data?.pode === false;
  const dica = motivoInicial ?? (disabled ? "Aguarde a operação atual terminar." : estadoQ.data?.pode === false ? estadoQ.data.motivo_bloqueio ?? "Troca de CD indisponível." : estadoQ.isError ? formatError(estadoQ.error) : "Trocar CD");
  const consultar = () => { if (!disabled && !motivoInicial) void estadoQ.refetch(); };
  async function abrir() {
    setAbrindo(true);
    try {
      const resultado = await estadoQ.refetch();
      if (resultado.error) throw resultado.error;
      if (!resultado.data?.pode) {
        toast.error(resultado.data?.motivo_bloqueio ?? "Troca de CD indisponível.");
        return;
      }
      onTrocar();
    } catch (error) { toast.error(formatError(error)); }
    finally { setAbrindo(false); }
  }
  return <TooltipProvider><Tooltip><TooltipTrigger asChild>
    <span className="inline-flex" tabIndex={bloqueado ? 0 : -1} onMouseEnter={consultar} onFocus={consultar} onClick={(event) => event.stopPropagation()}>
      <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Trocar CD" disabled={bloqueado || abrindo}
        onClick={(event) => { event.stopPropagation(); void abrir(); }}><ArrowLeftRight className="h-4 w-4" /></Button>
    </span>
  </TooltipTrigger><TooltipContent className="max-w-sm">{dica}</TooltipContent></Tooltip></TooltipProvider>;
}
