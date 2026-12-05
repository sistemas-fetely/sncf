import { AlertTriangle } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function FaixaInstrucaoExpedicaoVD({ instrucao, className }: { instrucao?: string | null; className?: string }) {
  if (!instrucao) return null;
  return (
    <section aria-label="Instrução para expedição" className={cn("flex items-start gap-3 rounded-md border border-warning bg-warning/25 p-4 text-warning-strong", className)}>
      <AlertTriangle className="h-7 w-7 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-sm font-semibold">Instrução para expedição</h3>
        <p className="whitespace-pre-wrap break-words text-base font-semibold">{instrucao}</p>
      </div>
    </section>
  );
}

export function SeloInstrucaoExpedicaoVD({ instrucao }: { instrucao?: string | null }) {
  if (!instrucao) return null;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex items-center gap-1 rounded border border-warning/50 bg-warning/25 px-1.5 py-0.5 text-xs font-semibold text-warning-strong">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Instrução
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm whitespace-pre-wrap break-words">{instrucao}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
