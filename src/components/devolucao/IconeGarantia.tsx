import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { GarantiaCaso } from "@/components/pedidos/GarantiaPedido";

/** Ícone pequeno ao lado do número: devolução aberta por um caso de garantia (link para o caso). */
export function IconeGarantia({ caso }: { caso: Pick<GarantiaCaso, "id" | "origem_id_externo" | "reposicao_id_externo"> | undefined }) {
  if (!caso) return null;
  const rotulo = `Aberta pela garantia ${caso.origem_id_externo ?? ""} → ${caso.reposicao_id_externo ?? ""}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link to={`/devolucoes?aba=garantias&caso=${caso.id}`} aria-label={rotulo} onClick={(e) => e.stopPropagation()} className="ml-1 inline-flex align-middle text-muted-foreground hover:text-foreground">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </TooltipTrigger>
      <TooltipContent>{rotulo}</TooltipContent>
    </Tooltip>
  );
}
