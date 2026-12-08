import { AlertTriangle } from "lucide-react";
import { avisosPosDescidaTrocaCd, ehTrocaCdEmAndamento, type EstadoTrocaCd } from "@/lib/pedidos/trocaCd";
import { cn } from "@/lib/utils";

export function AvisoPosDescidaTrocaCd({ estado }: { estado: EstadoTrocaCd | null | undefined }) {
  const avisos = estado ? avisosPosDescidaTrocaCd(estado) : [];
  if (!avisos.length) return null;
  return (
    <div className="rounded-md border border-warning/50 bg-warning/10 p-3 text-sm text-warning-strong">
      <p className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" aria-hidden="true" />Antes de confirmar</p>
      <ul className="list-disc space-y-1 pl-5">{avisos.map((aviso) => <li key={aviso}>{aviso}</li>)}</ul>
    </div>
  );
}

export function FaixaTrocaCdPausa({ nivel, motivo, className }: {
  nivel: string | null | undefined;
  motivo: string | null | undefined;
  className?: string;
}) {
  if (!ehTrocaCdEmAndamento(nivel, motivo)) return null;
  return (
    <span role="status" className={cn("flex items-start gap-2 rounded-md border border-warning/50 border-l-4 border-l-warning-strong bg-warning/15 p-2 text-xs text-warning-strong", className)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{motivo}</span>
    </span>
  );
}
