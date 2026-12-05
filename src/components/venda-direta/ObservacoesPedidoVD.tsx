import { AlertTriangle, MessageSquareText } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const temTexto = (s?: string | null) => !!s && s.trim() !== "";

/** Gaveta: instrução (atenção) e observação (neutra), cada uma só se tiver texto. */
export function BlocosObservacaoVD({ instrucao, observacao }: { instrucao?: string | null; observacao?: string | null }) {
  if (!temTexto(instrucao) && !temTexto(observacao)) return null;
  return (
    <div className="space-y-2">
      {temTexto(instrucao) && (
        <section aria-label="Instrução para expedição" className="flex items-start gap-2 rounded-md border border-warning bg-warning/25 p-3 text-warning-strong">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wide">Instrução para expedição</h3>
            <p className="whitespace-pre-wrap break-words text-sm font-semibold">{instrucao}</p>
          </div>
        </section>
      )}
      {temTexto(observacao) && (
        <section aria-label="Observação do pedido" className="flex items-start gap-2 rounded-md border bg-muted/40 p-3">
          <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Observação do pedido</h3>
            <p className="whitespace-pre-wrap break-words text-sm">{observacao}</p>
          </div>
        </section>
      )}
    </div>
  );
}

/** Lista: ícone ao lado do número; atenção se há instrução, neutro se só observação. */
export function IconeObservacaoVD({ instrucao, observacao }: { instrucao?: string | null; observacao?: string | null }) {
  const ti = temTexto(instrucao), to = temTexto(observacao);
  if (!ti && !to) return null;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} aria-label={ti ? "Tem instrução para expedição" : "Tem observação"}
            className={cn("inline-flex items-center rounded p-0.5", ti ? "bg-warning/25 text-warning-strong" : "text-muted-foreground")}>
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm space-y-2 whitespace-pre-wrap break-words">
          {ti && <div><div className="font-semibold">Instrução para expedição</div>{instrucao}</div>}
          {to && <div><div className="font-semibold">Observação do pedido</div>{observacao}</div>}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
