import { Truck } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { textoDespacho, tomDespacho, tooltipDespacho, type DespachoAlvo } from "@/lib/pedidos/despachoAlvo";
import { cn } from "@/lib/utils";

const TOM = { normal: "text-muted-foreground", atencao: "font-medium text-warning-strong", erro: "font-medium text-destructive-strong" } as const;
const TOM_SELO = { normal: "border-border bg-muted text-foreground", atencao: "border-warning/50 bg-warning/15 text-warning-strong", erro: "border-destructive/50 bg-destructive/10 text-destructive-strong" } as const;

/** VD-DESPACHAR-ATE: "despachar até dd/mm" (ou "separar até") com o tom da situação calculada no banco. */
export function SeloDespachoVD({ d, expectativa, variante = "linha", className }: {
  d: DespachoAlvo; expectativa: string | null | undefined; variante?: "linha" | "selo"; className?: string;
}) {
  const texto = textoDespacho(d, expectativa, variante === "selo");
  if (!texto) return null;
  const tom = d.despachar_ate ? tomDespacho(d) : "normal";
  const dica = tooltipDespacho(d, expectativa);
  const corpo = variante === "selo"
    ? <span className={cn("inline-flex items-center gap-0.5 rounded border px-1 text-[11px] leading-tight", TOM_SELO[tom], className)}><Truck className="h-3 w-3" aria-hidden="true" />{texto}</span>
    : <span className={cn("block text-xs", TOM[tom], className)}>{texto}</span>;
  if (!dica) return corpo;
  return <Tooltip><TooltipTrigger asChild>{corpo}</TooltipTrigger><TooltipContent className="max-w-[280px]">{dica}</TooltipContent></Tooltip>;
}
