import { createContext, useContext, useEffect, type ReactNode } from "react";
import { toast } from "sonner";
import { useBonificacaoNatureza } from "@/hooks/pedidos/useBonificacaoNatureza";
import type { InfoBonificacao } from "@/lib/pedidos/tagBonificado";
import { TagBonificado } from "./TagBonificado";

const Ctx = createContext<Map<string, InfoBonificacao> | undefined>(undefined);

/** Lê natureza de todos os pedidos da tela numa chamada; cada tag consulta o mapa. */
export function BonificacaoProvider({ ids, children }: { ids: string[]; children: ReactNode }) {
  const q = useBonificacaoNatureza(ids);
  useEffect(() => { if (q.error) toast.error((q.error as Error).message); }, [q.error]);
  return <Ctx.Provider value={q.data}>{children}</Ctx.Provider>;
}

/** Só aparece para pedido bonificado (natureza da operação ou concessão registrada). */
export function TagBonificadoPedido({ pedidoId, className }: { pedidoId: string | null | undefined; className?: string }) {
  const mapa = useContext(Ctx);
  const info = pedidoId ? mapa?.get(pedidoId) : undefined;
  return info ? <TagBonificado info={info} className={className} /> : null;
}
