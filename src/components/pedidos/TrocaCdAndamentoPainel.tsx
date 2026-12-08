import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { formatarPrazoTrocaCd, mensagemResultadoTrocaCd, prazoTrocaCdUrgente, type ResultadoTrocaCd } from "@/lib/pedidos/trocaCd";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useTrocaCdEstado } from "./useTrocaCdEstado";

type AcaoTroca = "xpm" | "desistir";

function validarResultado(valor: unknown): ResultadoTrocaCd {
  const resultado = valor as ResultadoTrocaCd | null;
  if (resultado?.ok === false) throw new Error(resultado.erro ?? "Não foi possível concluir a ação da troca de CD.");
  return resultado ?? {};
}

export function TrocaCdAndamentoPainel({ pedidoId, onMudou }: {
  pedidoId: string;
  onMudou: () => void | Promise<void>;
}) {
  const qc = useQueryClient();
  const estadoQ = useTrocaCdEstado(pedidoId);
  const [confirmacao, setConfirmacao] = useState<AcaoTroca | null>(null);
  const troca = estadoQ.data?.troca ?? null;

  const acao = useMutation({
    mutationFn: async (tipo: AcaoTroca) => {
      if (!troca) throw new Error("A troca de CD não está mais disponível.");
      if (tipo === "xpm") {
        const { data, error } = await supabase.rpc("fn_troca_cd_confirmar_xpm" as never, { p_troca_id: troca.id } as never);
        if (error) throw error;
        return validarResultado(data);
      }
      const { data, error } = await supabase.rpc("fn_troca_cd_desistir" as never, { p_troca_id: troca.id, p_motivo: "" } as never);
      if (error) throw error;
      return validarResultado(data);
    },
    onSuccess: async (resultado) => {
      const mensagem = mensagemResultadoTrocaCd(resultado, troca?.para);
      if (!mensagem) throw new Error("A troca de CD retornou um resultado não reconhecido.");
      toast.success(mensagem);
      setConfirmacao(null);
      await invalidarPedido(qc, pedidoId);
      await onMudou();
    },
    onError: (erro) => toast.error(formatError(erro)),
  });

  if (!troca) return null;

  return (
    <section aria-label="Troca de CD em andamento" className="min-w-0 max-w-full space-y-3 rounded-md border border-warning/50 border-l-4 border-l-warning-strong bg-warning/15 p-3 text-sm text-warning-strong">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-medium">Troca de CD em andamento: {troca.de} <ArrowRight className="inline h-3.5 w-3.5" aria-hidden="true" /> {troca.para}</p>
          {troca.motivo && <p className="text-xs">Motivo: {troca.motivo}</p>}
        </div>
      </div>

      <ul className="space-y-2">
        {troca.pendente_nf ? (
          <li className={cn("text-xs", prazoTrocaCdUrgente(troca.nf_prazo_cancelamento) && "font-medium text-destructive")}>
            Cancelar a NF {troca.nf_numero} no Bling até {formatarPrazoTrocaCd(troca.nf_prazo_cancelamento)}
          </li>
        ) : troca.nf_numero != null ? (
          <li className="flex items-center gap-1.5 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />NF {troca.nf_numero} cancelada ✓</li>
        ) : null}

        {troca.pendente_xpm && (
          <li className="flex flex-wrap items-center gap-2 text-xs">
            <span>Cancelar o pedido na XPM</span>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={acao.isPending} onClick={() => setConfirmacao("xpm")}>
              {acao.isPending && acao.variables === "xpm" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}XPM cancelou
            </Button>
          </li>
        )}
        {troca.xpm_cancelada_em && <li className="flex items-center gap-1.5 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Cancelado na XPM ✓</li>}
      </ul>

      {troca.ultimo_erro && <p role="alert" className="text-xs font-medium text-destructive">Não consegui concluir: {troca.ultimo_erro}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs">Quando as pendências zerarem, o pedido desce sozinho no CD novo.</p>
        {troca.pode_desistir && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={acao.isPending} onClick={() => setConfirmacao("desistir")}>Desistir da troca</Button>}
      </div>

      <AlertDialog open={confirmacao === "xpm"} onOpenChange={(aberto) => { if (!aberto && !acao.isPending) setConfirmacao(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar cancelamento na XPM</AlertDialogTitle>
            <AlertDialogDescription>Confirma que a XPM cancelou o pedido? Depois disso não dá para desistir da troca.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={acao.isPending}>Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={acao.isPending} onClick={() => acao.mutate("xpm")}>Confirmar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmacao === "desistir"} onOpenChange={(aberto) => { if (!aberto && !acao.isPending) setConfirmacao(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desistir da troca de CD?</AlertDialogTitle>
            <AlertDialogDescription>Confirma que deseja desistir desta troca de CD?</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={acao.isPending}>Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={acao.isPending} onClick={() => acao.mutate("desistir")}>Desistir da troca</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
