import { usePedidoRentabilidade } from "@/hooks/financas/usePedidoRentabilidade";
import { ROTULO_PENDENCIA, ROTULO_TAXA_FONTE } from "@/lib/faturamento/margemPedido";
import { cn } from "@/lib/utils";
import { formatError } from "@/lib/format-error";

const brl = (v: number | null | undefined) =>
  v == null ? "não apurado" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Margem de contribuição do pedido, com a quebra (fonte: vw_pedido_rentabilidade). */
export function MargemPedidoBloco({ pedidoId }: { pedidoId: string | undefined }) {
  const { data, isLoading, error } = usePedidoRentabilidade(pedidoId);
  if (isLoading) return <div className="border-t pt-3"><div className="h-3 w-40 rounded bg-muted animate-pulse" /></div>;
  if (error) return <p className="border-t pt-3 text-xs text-destructive">Erro ao carregar margem: {formatError(error)}</p>;
  if (!data) return null;
  const linhas: [string, number | null, string?][] = [
    ["Receita de produto", data.receita_produto, data.receita_fonte === "pedido" ? "pelos itens do pedido" : "pela NF"],
    ["Frete cobrado", data.frete_cobrado],
    ["− ICMS", data.icms],
    ["− CMV", data.cmv],
    ["− Frete real", data.frete_real, data.frete_fonte ?? undefined],
    ["− Taxas de pagamento", data.taxa_pagamento, ROTULO_TAXA_FONTE[data.taxa_fonte ?? ""] ?? data.taxa_fonte ?? undefined],
    ...(data.comissao_representante != null || (data.pendencias ?? []).includes("comissao_nao_apurada")
      ? [["− Comissão", data.comissao_representante] as [string, number | null]] : []),
  ];
  const neg = Number(data.margem_contribuicao ?? 0) < 0;
  return (
    <div className="border-t pt-3 space-y-1 text-xs">
      <div className="font-medium text-sm">Margem de contribuição</div>
      {linhas.map(([l, v, f]) => (
        <div key={l} className="flex justify-between gap-2">
          <span className="text-muted-foreground">{l}{f && <span className="ml-1 text-[10px]">({f})</span>}</span>
          <span className={cn("tabular-nums", v == null && "text-warning")}>{brl(v)}</span>
        </div>
      ))}
      <div className={cn("flex justify-between border-t pt-1 font-medium", neg && "text-destructive")}>
        <span>Margem</span>
        <span className="tabular-nums">{brl(data.margem_contribuicao)} · {data.margem_pct == null ? "—" : `${(data.margem_pct * 100).toFixed(1)}%`}</span>
      </div>
      {!data.completo && (
        <p className="text-[11px] text-warning">Incompleto: {(data.pendencias ?? []).map((p) => ROTULO_PENDENCIA[p] ?? p).join(" · ")}</p>
      )}
    </div>
  );
}
