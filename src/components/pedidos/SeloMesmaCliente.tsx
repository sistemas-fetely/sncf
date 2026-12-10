import { useNavigate } from "react-router-dom";
import { Users } from "lucide-react";
import { Selo } from "@/components/ui/selo";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIrmaosExpedicao } from "@/hooks/pedidos/useIrmaosExpedicao";
import { rotuloMesmaCliente, situacaoIrmao, type GrupoIrmaos } from "@/lib/pedidos/irmaosExpedicao";

/**
 * DESPACHAR-JUNTO: "Mesma cliente: +N (SHP-2007 · etapa)". Clique abre o irmão
 * (o primeiro, ou o escolhido no tooltip). Vive dentro de linhas clicáveis, por
 * isso para a propagação do clique.
 */
export function SeloMesmaCliente({ grupo, rotulosEtapa, onAbrir }: {
  grupo: GrupoIrmaos | undefined;
  rotulosEtapa?: Map<string, string>;
  /** Padrão: abre a ficha do pedido. */
  onAbrir?: (pedidoId: string) => void;
}) {
  const navigate = useNavigate();
  if (!grupo || grupo.irmaos.length === 0) return null;
  const abrir = (id: string) => (onAbrir ? onAbrir(id) : navigate(`/pedidos/${id}`));
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          className="inline-flex max-w-full cursor-pointer"
          onClick={(e) => { e.stopPropagation(); abrir(grupo.irmaos[0].pedido_id); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); abrir(grupo.irmaos[0].pedido_id); } }}
        >
          <Selo estado="info" className="max-w-full gap-1 whitespace-normal text-left"><Users className="h-3 w-3 shrink-0" aria-hidden="true" />{rotuloMesmaCliente(grupo, rotulosEtapa)}</Selo>
        </span>
      </TooltipTrigger>
      <TooltipContent className="space-y-1">
        <p className="text-xs">Mesmo endereço e mesmo CD — pode sair numa caixa só.</p>
        {grupo.irmaos.map((i) => (
          <button key={i.pedido_id} type="button" className="block text-left text-xs underline"
            onClick={(e) => { e.stopPropagation(); abrir(i.pedido_id); }}>
            {i.id_externo} · {situacaoIrmao(i, rotulosEtapa)}{i.cd_escolhido ? ` · ${i.cd_codigo}` : " · CD a escolher"}
          </button>
        ))}
        {grupo.junto_com_guia_externo && <p className="text-xs">Vai na caixa do {grupo.junto_com_guia_externo}</p>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Versão de um pedido só (gavetas e ficha): lê os irmãos daquele pedido. */
export function SeloMesmaClientePedido({ pedidoId, onAbrir }: { pedidoId: string | null | undefined; onAbrir?: (pedidoId: string) => void }) {
  const q = useIrmaosExpedicao(pedidoId ? [pedidoId] : []);
  return <SeloMesmaCliente grupo={pedidoId ? q.data?.get(pedidoId) : undefined} onAbrir={onAbrir} />;
}
