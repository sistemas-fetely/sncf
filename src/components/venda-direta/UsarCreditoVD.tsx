import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { usePermissaoAcao } from "@/hooks/usePermissaoAcao";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LinkCartaoPainel, parcelasPadrao, useCfgParcelas } from "./LinkCartao";
import type { LinhaGaveta } from "./GavetaPedidoVD";
import { invalidarVendaDireta } from "./queryKeys";
import { aplicarCreditosFIFO, concluirCreditoVD, podeUsarCreditoVD, resumoCreditoVD, type AplicacaoCreditoVD, type CreditoAplicadoVD } from "./creditoVD";
import { useHaveresVD } from "./useHaveresVD";

interface PagamentoRemontado { ok: boolean; erro?: string; valor: number; valor_a_pagar?: number }

export function UsarCreditoVD({ linha, parceiroId, onClose }: {
  linha: LinhaGaveta; parceiroId: string; onClose: () => void;
}) {
  const qc = useQueryClient();
  const permissao = usePermissaoAcao("acao.pedido_dinheiro");
  const haveresQ = useHaveresVD(parceiroId);
  const cfgQ = useCfgParcelas();
  const [aplicado, setAplicado] = useState<CreditoAplicadoVD | null>(null);
  const [pagamento, setPagamento] = useState<PagamentoRemontado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const saldo = (haveresQ.data ?? []).reduce((s, h) => s + Number(h.saldo), 0);
  const resumo = resumoCreditoVD(Number(linha.valor_liquido ?? 0), Number(linha.credito_aplicado ?? 0), saldo);

  const atualizar = () => Promise.all([
    invalidarVendaDireta(qc),
    qc.invalidateQueries({ queryKey: ["haveres-parceiro", parceiroId] }),
  ]);
  async function fechar() {
    try { await atualizar(); onClose(); }
    catch (e) { setErro(rawMessage(e)); toast.error(rawMessage(e)); }
  }
  const mutation = useMutation({
    mutationFn: async () => {
      setErro(null);
      if (!permissao.permitido) throw new Error("Sem permissão (acao.pedido_dinheiro).");
      const resultado = await concluirCreditoVD(aplicado, async () => {
        if (!podeUsarCreditoVD(linha, saldo)) throw new Error("Pedido não está disponível para aplicar crédito.");
        const atuais = await haveresQ.refetch();
        if (atuais.error) throw atuais.error;
        return aplicarCreditosFIFO(atuais.data ?? [], async (id) => {
          const { data, error } = await supabase.rpc("aplicar_haver_pedido", {
            p_haver_id: id, p_pedido_id: linha.id,
          });
          if (error) throw error;
          const r = data as unknown as AplicacaoCreditoVD & { erro?: string };
          if (r?.ok === false) throw new Error(r.erro ?? "Falha ao aplicar crédito.");
          return r;
        });
      }, setAplicado, async () => {
        const { data, error } = await supabase.rpc("vd_remontar_pagamento", { p_pedido_id: linha.id });
        if (error) throw error;
        const r = data as unknown as PagamentoRemontado;
        if (!r?.ok) throw new Error(r?.erro ?? "Falha ao remontar pagamento.");
        if (!Number.isFinite(Number(r.valor_a_pagar ?? r.valor)) || Number(r.valor_a_pagar ?? r.valor) <= 0)
          throw new Error("Pagamento remontado sem valor válido para a diferença.");
        return r;
      });
      setPagamento(resultado.pagamento);
      return resultado.aplicado;
    },
    onSuccess: async (r) => {
      try {
        await atualizar();
        if (r.caso === "haver_cobre_pedido") {
          toast.success("Crédito cobre o pedido — pedido avançou");
          onClose();
        }
      } catch (e) { setErro(rawMessage(e)); toast.error(rawMessage(e)); }
    },
    onError: async (e) => {
      setErro(rawMessage(e)); toast.error(rawMessage(e));
      // Partial FIFO success is real: refresh the remaining credit before retry.
      try { await atualizar(); } catch (refreshError) { toast.error(rawMessage(refreshError)); }
    },
  });
  const valor = pagamento?.valor_a_pagar ?? pagamento?.valor ?? aplicado?.diferenca ?? resumo.restante;
  const queryErro = haveresQ.error ?? (linha.pagamento === "cartao" ? cfgQ.error : null);
  const pronto = haveresQ.isSuccess && !queryErro && permissao.permitido &&
    (aplicado !== null || podeUsarCreditoVD(linha, saldo));

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !mutation.isPending) void fechar(); }}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Usar crédito do cliente · {linha.id_externo}</DialogTitle>
          <DialogDescription>{linha.cliente_nome} · Valor do pedido: {formatBRL(linha.valor_liquido)}</DialogDescription>
        </DialogHeader>
        {!aplicado && (
          <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-3 border-y py-3">
              <div><dt className="text-xs text-muted-foreground">Crédito disponível</dt><dd className="text-lg font-medium tabular-nums">{haveresQ.isPending ? "—" : formatBRL(saldo)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Valor do pedido</dt><dd className="text-lg font-medium tabular-nums">{formatBRL(linha.valor_liquido)}</dd></div>
            </dl>
            {Number(linha.credito_aplicado ?? 0) > 0 && <p className="text-sm">Crédito já aplicado: {formatBRL(linha.credito_aplicado ?? 0)} · Restante: {formatBRL(resumo.restante)}</p>}
            {haveresQ.isSuccess && <p className="text-sm font-medium">{saldo <= 0 ? "Nenhum crédito disponível para este cliente." : resumo.caso === "sobra" ? `Crédito cobre o pedido e sobra ${formatBRL(resumo.sobra)}` : resumo.caso === "cobre" ? "Crédito cobre o pedido exatamente" : `Crédito cobre ${formatBRL(saldo)} — faltam ${formatBRL(resumo.falta)}`}</p>}
          </div>
        )}
        {aplicado && aplicado.caso === "diferenca_a_cobrar" && <p className="text-sm font-medium">Crédito de {formatBRL(aplicado.totalAplicado)} aplicado · restam {formatBRL(valor)} a cobrar — reenvie o pagamento ao cliente.</p>}
        {queryErro && <p role="alert" className="text-sm text-destructive">{rawMessage(queryErro)}</p>}
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        {pagamento && (linha.pagamento === "cartao_maquininha" ? (
          <p className="border border-warning/50 bg-warning/10 p-3 text-sm font-medium">Aguardando comprovante da maquininha — passe o cartão e use "Anexar comprovante" para liberar o pedido.</p>
        ) : (
          <LinkCartaoPainel pedidoId={linha.id} idExterno={linha.id_externo} total={valor}
            meio={linha.pagamento === "cartao" ? "cartao" : "pix"}
            clienteNome={linha.cliente_nome} telefone={linha.cliente_telefone}
            maxParcelas={linha.pagamento === "cartao" && cfgQ.data ? parcelasPadrao(cfgQ.data, valor) : undefined} />
        ))}
        <DialogFooter>
          <Button variant="outline" disabled={mutation.isPending} onClick={() => void fechar()}>{aplicado ? "Fechar" : "Cancelar"}</Button>
          {!pagamento && <Button disabled={!pronto || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{aplicado ? "Remontar pagamento" : "Confirmar"}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}