import { InstrucaoExpedicaoPedido } from "@/components/pedidos/InstrucaoExpedicaoPedido";
import { CodProduto } from "@/components/produto/CodProduto";
import { GarantiaPedido } from "@/components/pedidos/GarantiaPedido";
import { SeloMesmaClientePedido } from "@/components/pedidos/SeloMesmaCliente";
import { useLocation, useNavigate } from "react-router-dom";
import { abrirDetalhe } from "@/lib/navegacao/abrirDetalhe";
import { ExternalLink, ArrowRight } from "lucide-react";
import { PedidoCanalDrawer, BlocoPedidoCanal as Bloco, LinhaPedidoCanal as Linha } from "./PedidoCanalDrawer";
import { Button } from "@/components/ui/button";
import { Selo, type EstadoSelo } from "@/components/ui/selo";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EncerrarCasoB2c } from "@/components/vendas/EncerrarCasoB2c";
import { fmtDataHora } from "@/lib/data";
import { useItensB2c, usePedidoAlertaDim, type PedidoB2cRow, type AlertaDim } from "@/hooks/vendas/useB2c";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { EnderecoEntregaBloco } from "@/components/pedidos/EnderecoEntregaBloco";
import { BotaoTrocaCd } from "@/components/pedidos/BotaoTrocaCd";
import { TrocaCdAndamentoPainel } from "@/components/pedidos/TrocaCdAndamentoPainel";
import { BotaoClonarVD, VinculoClonePedido } from "@/components/venda-direta/ClonePedidoVD";

function useEnderecoEntrega(pedidoId: string | null | undefined, ativo: boolean) {
  return useQuery({
    queryKey: ["pedido-endereco-entrega", pedidoId],
    enabled: ativo && !!pedidoId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pedidos").select("endereco_entrega").eq("id", pedidoId!).maybeSingle();
      if (error) throw error;
      return (data?.endereco_entrega ?? null) as Record<string, unknown> | null;
    },
  });
}

function txt(v: string | null | undefined): string {
  return v && String(v).trim() !== "" ? String(v) : "—";
}

interface Props {
  pedido: PedidoB2cRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTrocarCd: (pedido: PedidoB2cRow) => void;
  onMudou: () => void | Promise<void>;
}

export function PedidoB2cDrawer({ pedido, open, onOpenChange, onTrocarCd, onMudou }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: itens, isLoading } = useItensB2c(open ? pedido?.shopify_id ?? null : null);

  // Mesmo padrao da ShopifyB2c: o codigo do alerta vira rotulo/severidade via a
  // tabela pedido_alerta_dim — nunca mapa fixo no codigo.
  const { data: alertasDim } = usePedidoAlertaDim();
  const mapaAlerta = new Map<string, AlertaDim>();
  (alertasDim ?? []).forEach((a) => mapaAlerta.set(a.codigo, a));
  const severidadeDoAlerta = (codigo: string | null): EstadoSelo => {
    if (!codigo) return "muted";
    const s = mapaAlerta.get(codigo)?.severidade;
    if (s === "success" || s === "warning" || s === "destructive" || s === "info" || s === "muted") {
      return s;
    }
    return "muted";
  };
  const rotuloDoAlerta = (codigo: string | null): string => {
    if (!codigo) return "";
    const a = mapaAlerta.get(codigo);
    if (a?.rotulo) return a.rotulo;
    return codigo.replace(/_/g, " ");
  };


  // quantity e o original da compra; current_quantity e o que vale apos edicao na
  // loja. Linhas legadas (current_quantity nulo) caem para quantity. Linha com
  // quantidade vigente zero foi removida na loja: sai da tabela, mas e listada
  // abaixo para a edicao ficar visivel.
  const qtdVigente = (it: { quantity: number; current_quantity: number | null }) =>
    it.current_quantity ?? it.quantity;
  const itensVigentes = (itens ?? []).filter((it) => qtdVigente(it) > 0);
  const itensRemovidos = (itens ?? []).filter((it) => qtdVigente(it) === 0);

  return (
    <PedidoCanalDrawer open={open} onOpenChange={onOpenChange}
      titulo={txt(pedido?.order_name)}
      descricao={<>{txt(pedido?.cliente)} · {formatDateBR(pedido?.data_pedido)} · {pedido?.estagio_rotulo ?? "—"}</>}
      cabecalho={<>
          {pedido && (
            <div className="flex flex-wrap gap-2 pt-2">
              <BotaoTrocaCd pedidoId={pedido.pedido_id} onTrocar={() => onTrocarCd(pedido)} />
              <EncerrarCasoB2c pedido={pedido} variante="botao" onFeito={() => onOpenChange(false)} />
              <BotaoClonarVD pedidoId={pedido.pedido_id} />
            </div>
          )}
          {pedido?.estagio === "encerrado" && pedido.encerrado_motivo && (
            <div className="mt-2 rounded-md border border-border bg-muted/40 p-2 text-sm">
              <p className="text-xs text-muted-foreground">Encerrado sem entrega em {fmtDataHora(pedido.encerrado_em)}</p>
              <p>{pedido.encerrado_motivo}</p>
            </div>
          )}
          {pedido?.estagio === "entregue" && pedido.entrega_fonte === "declarado" && (
            <div className="mt-2 rounded-md border border-border bg-muted/40 p-2 text-sm">
              <p className="text-xs text-muted-foreground">Entrega declarada à mão{pedido.entrega_declarada_em ? ` em ${fmtDataHora(pedido.entrega_declarada_em)}` : ""}</p>
              {pedido.entregue_motivo && <p>{pedido.entregue_motivo}</p>}
            </div>
          )}
      </>}
    >
          {pedido?.pedido_id && <TrocaCdAndamentoPainel pedidoId={pedido.pedido_id} onMudou={onMudou} />}
          {pedido?.pedido_id && <VinculoClonePedido pedidoId={pedido.pedido_id} />}
          {pedido?.pedido_id && <GarantiaPedido pedidoId={pedido.pedido_id} />}
          {pedido?.pedido_id && <SeloMesmaClientePedido pedidoId={pedido.pedido_id} />}
          {pedido?.pedido_id && <InstrucaoExpedicaoPedido key={`instr-${pedido.pedido_id}`} pedidoId={pedido.pedido_id} />}
          {/* Pedido */}
          <Bloco titulo="Pedido">
            <div className="rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Código</TableHead>
                    <TableHead>Descrição</TableHead>
                    <TableHead className="text-right">Qtd</TableHead>
                    <TableHead className="text-right">Unit.</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={5}>
                        <Skeleton className="h-4 w-32" />
                      </TableCell>
                    </TableRow>
                  ) : itensVigentes.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                        Sem itens registrados.
                      </TableCell>
                    </TableRow>
                  ) : (
                    itensVigentes.map((it) => (
                      <TableRow key={it.id}>
                        <TableCell><CodProduto chave={it.sku} /></TableCell>
                        <TableCell className="text-xs">{txt(it.product_name)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{qtdVigente(it)}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatBRL(it.unit_price)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatBRL(Number(it.unit_price) * qtdVigente(it))}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            {itensRemovidos.length > 0 && (
              <p className="pt-1 text-xs text-muted-foreground">
                {itensRemovidos.length === 1
                  ? "1 item removido na loja depois da compra: "
                  : `${itensRemovidos.length} itens removidos na loja depois da compra: `}
                {itensRemovidos.map((it) => txt(it.sku)).join(", ")}
              </p>
            )}
            <div className="space-y-1 pt-1">
              <Linha rotulo="Subtotal">{formatBRL(pedido?.subtotal)}</Linha>
              <Linha rotulo="Desconto">{formatBRL(pedido?.discount_amount)}</Linha>
              <Linha rotulo="Frete">{formatBRL(pedido?.shipping_cost)}</Linha>
              <Linha rotulo="Total">
                <span className="font-medium tabular-nums">{formatBRL(pedido?.total)}</span>
              </Linha>
            </div>
            <div className="space-y-1 pt-1">
              <EnderecoB2c pedido={pedido} open={open} />
              <Linha rotulo="Modal de envio">{txt(pedido?.shipping_method)}</Linha>
            </div>
          </Bloco>

          {/* Financeiro */}
          <Bloco titulo="Financeiro">
            <div className="space-y-1">
              <Linha rotulo="Forma de pagamento">{txt(pedido?.payment_method)}</Linha>
              <Linha rotulo="Status financeiro">{txt(pedido?.financial_status)}</Linha>
              <Linha rotulo="Pago em">{formatDateBR(pedido?.paid_at)}</Linha>
              <Linha rotulo="Nota fiscal">
                {pedido?.tem_nf ? (
                  <>
                    {txt(pedido?.nf_refs)}
                    {pedido?.nf_data_emissao ? ` · ${formatDateBR(pedido.nf_data_emissao)}` : ""}
                  </>
                ) : (
                  <Selo estado="warning">Sem NF</Selo>
                )}
              </Linha>
              <Linha rotulo="Recebimento MP">
                {pedido?.tem_recebimento ? (
                  <>
                    {formatBRL(pedido?.liquido_mp)} líquido · taxa {formatBRL(pedido?.taxa_mp)}
                  </>
                ) : (
                  <Selo estado="muted">Sem conciliação</Selo>
                )}
              </Linha>
              <Linha rotulo="Situação financeira">{txt(pedido?.situacao_financeira)}</Linha>
              {Number(pedido?.refunded_amount ?? 0) > 0 && (
                <Linha rotulo="Reembolsado">{formatBRL(pedido?.refunded_amount)}</Linha>
              )}
            </div>
          </Bloco>

          {/* Logística */}
          <Bloco titulo="Logística">
            <div className="space-y-1">
              <Linha rotulo="XPM">{txt(pedido?.xpm_codigo)}</Linha>
              <Linha rotulo="Estágio XPM">{txt(pedido?.xpm_estagio)}</Linha>
              <Linha rotulo="Situação">
                {pedido?.alerta ? (
                  <Selo estado={severidadeDoAlerta(pedido.alerta)}>{rotuloDoAlerta(pedido.alerta)}</Selo>
                ) : (
                  "—"
                )}
              </Linha>
              <Linha rotulo="Horas de ciclo">
                {pedido?.xpm_horas_ciclo != null ? `${Number(pedido.xpm_horas_ciclo).toFixed(1)} h` : "—"}
              </Linha>
              <Linha rotulo="Rastreio">
                {pedido?.tracking_number ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-xs">{pedido.tracking_number}</span>
                    {pedido.tracking_url && (
                      <a
                        href={pedido.tracking_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground transition-colors hover:text-gold"
                        title="Abrir rastreio"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </span>
                ) : (
                  "—"
                )}
              </Linha>
              <Linha rotulo="Transportadora">{txt(pedido?.tracking_company)}</Linha>
              <Linha rotulo="Status do rastreio">{txt(pedido?.rastreio_status)}</Linha>
              <Linha rotulo="Entrega prevista">{formatDateBR(pedido?.entrega_prevista)}</Linha>
            </div>
          </Bloco>

          {/* Link para o pedido no trilho geral */}
          {pedido?.pedido_id && (
            <Bloco titulo="Trilho geral">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between"
                onClick={() =>
                  abrirDetalhe(navigate, location, `/pedidos/${pedido.pedido_id}`, {
                    foco: pedido.pedido_id!,
                    label: "Pedidos B2C",
                  })
                }
              >
                Abrir pedido {txt(pedido.id_externo)}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Bloco>
          )}
    </PedidoCanalDrawer>
  );
}

function EnderecoB2c({ pedido, open }: { pedido: PedidoB2cRow | null; open: boolean }) {
  const { data, isLoading } = useEnderecoEntrega(pedido?.pedido_id, open);
  if (isLoading) return <Skeleton className="h-12 w-full" />;
  const fallback = {
    cidade: pedido?.shipping_city, uf: pedido?.shipping_province, cep: pedido?.shipping_zip,
  } as Record<string, unknown>;
  return <EnderecoEntregaBloco endereco={data ?? fallback} />;
}
