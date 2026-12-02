// Desistência da devolução: a RPC pronta decide se pode cancelar e mantém/restaura a venda e os boletos.
import { useId, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { rawMessage } from "@/lib/format-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type DesistirInfo = { pode: boolean; motivo: string | null };
export function podeConfirmarDesistencia(info: DesistirInfo | undefined, motivo: string, ocupado = false) {
  return info?.pode === true && motivo.trim().length >= 5 && !ocupado;
}

export type GatilhoCancelar = { abrir: () => void; desabilitado: boolean; bloqueio: string | null };
export function CancelarDevolucao({ devolucaoId, numero, onCancelou, motivoInicial = "", renderTrigger }: {
  devolucaoId: string; numero: string | null; onCancelou: () => void | Promise<void>;
  /** Motivo pré-preenchido ao abrir o diálogo (editável). */
  motivoInicial?: string;
  /** Gatilho externo; sem ele, o botão padrão "Cancelar devolução". */
  renderTrigger?: (g: GatilhoCancelar) => ReactNode;
}) {
  const motivoId = useId();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const permissao = usePermissaoAcaoOuSuperAdmin("acao.pedido_devolver");
  const infoQ = useQuery({
    queryKey: ["devolucao", "desistir-info", devolucaoId],
    queryFn: async (): Promise<DesistirInfo> => {
      const { data, error } = await supabase.rpc("fn_devolucao_desistir_info" as never, { p_devolucao_id: devolucaoId } as never);
      if (error) throw error;
      const info = data as unknown as DesistirInfo | null;
      if (!info || typeof info.pode !== "boolean") throw new Error("Não foi possível consultar o cancelamento da devolução.");
      return info;
    },
  });
  const info = infoQ.isError ? undefined : infoQ.data;
  const cancelar = useMutation({
    mutationFn: async () => {
      if (!permissao.permitido) throw new Error("Sem permissão para cancelar devolução.");
      if (!info?.pode) throw new Error(info?.motivo ?? "Não é possível cancelar esta devolução.");
      if (!podeConfirmarDesistencia(info, motivo)) throw new Error("Informe o motivo (mínimo 5 caracteres).");
      const { data, error } = await supabase.rpc("fn_devolucao_desistir" as never, {
        p_devolucao_id: devolucaoId, p_motivo: motivo.trim(),
      } as never);
      if (error) throw error;
      const resultado = data as unknown as { ok: boolean; erro?: string } | null;
      if (!resultado?.ok) throw new Error(resultado?.erro ?? "O banco recusou o cancelamento da devolução.");
    },
    onSuccess: async () => {
      await onCancelou();
      setAberto(false);
      toast.success("Devolução cancelada. A venda segue valendo.");
    },
  });
  const bloqueio = infoQ.isError ? rawMessage(infoQ.error)
    : !info ? "Consultando cancelamento…"
    : !info.pode ? info.motivo ?? "Não é possível cancelar esta devolução."
    : permissao.carregando ? "Consultando permissão…"
    : !permissao.permitido ? "Sem permissão para cancelar devolução." : null;

  const abrir = () => { setMotivo(motivoInicial); setAberto(true); };
  return (
    <>
      {renderTrigger ? renderTrigger({ abrir, desabilitado: !!bloqueio || cancelar.isPending, bloqueio }) : <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex" tabIndex={bloqueio ? 0 : undefined}>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" disabled={!!bloqueio || cancelar.isPending}
              onClick={abrir}>Cancelar devolução</Button>
          </span>
        </TooltipTrigger>
        {bloqueio && <TooltipContent className="max-w-xs">{bloqueio}</TooltipContent>}
      </Tooltip>}
      {infoQ.isError && <span role="alert" className="text-xs text-destructive">{rawMessage(infoQ.error)}</span>}
      <Dialog open={aberto} onOpenChange={(v) => { if (!cancelar.isPending) setAberto(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar devolução {numero ?? ""}</DialogTitle>
            <DialogDescription>Use quando a devolução não vai acontecer (ex.: o cliente não postou ou desistiu). A devolução é cancelada e a venda segue valendo. No B2B os boletos voltam como estavam.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); try { await cancelar.mutateAsync(); } catch (erro) { toast.error(rawMessage(erro)); } }}>
            <div className="space-y-2">
              <Label htmlFor={motivoId}>Motivo</Label>
              <Textarea id={motivoId} required minLength={5} value={motivo} disabled={cancelar.isPending} onChange={(e) => setMotivo(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" disabled={cancelar.isPending} onClick={() => setAberto(false)}>Voltar</Button>
              <Button type="submit" size="sm" variant="destructive" disabled={!permissao.permitido || !podeConfirmarDesistencia(info, motivo, cancelar.isPending)}>
                {cancelar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Cancelar devolução
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}