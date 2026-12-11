import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { tagBonificado, type InfoBonificacao } from "@/lib/pedidos/tagBonificado";

/** Tag única de pedido bonificado: cor e texto pela natureza do motivo (banco); tooltip com o motivo exato. */
export function TagBonificado({ info, className }: { info: InfoBonificacao | null | undefined; className?: string }) {
  const t = tagBonificado(info);
  const tag = <Badge variant="outline" className={cn("text-[10px] gap-1", t.classe, className)}>{t.rotulo}</Badge>;
  return (
    <Tooltip>
      <TooltipTrigger asChild><span className="inline-flex">{tag}</span></TooltipTrigger>
      <TooltipContent>{t.motivo ?? "Bonificação sem concessão registrada"}</TooltipContent>
    </Tooltip>
  );
}
