import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { podeLiberarCreditoAntesConferencia } from "@/lib/devolucao/desfechoCancelamento";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useEhAdminDevolucao } from "./ReenvioDevolucao";

export function LiberarCreditoDevolucao({ devolucao, onLiberado }: {
  devolucao: { id: string; canal: string | null; desfecho: string | null; haver_id: string | null; status: string | null };
  onLiberado: () => Promise<void> | void;
}) {
  const admin = useEhAdminDevolucao().data === true;
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [rodando, setRodando] = useState(false);
  const visivel = podeLiberarCreditoAntesConferencia({
    canal: devolucao.canal,
    desfecho: devolucao.desfecho,
    haverId: devolucao.haver_id,
    status: devolucao.status,
    admin,
  });

  const confirmar = async () => {
    setRodando(true);
    try {
      const { data, error } = await supabase.rpc("devolucao_liberar_credito", {
        p_devolucao_id: devolucao.id,
        p_motivo: motivo.trim(),
      });
      if (error) {
        toast.error(rawMessage(error));
        return;
      }
      const valor = Number((data as { valor?: number | string } | null)?.valor ?? 0);
      toast.success(`Crédito de ${formatBRL(valor)} liberado para o cliente`);
      await onLiberado();
      setAberto(false);
      setMotivo("");
    } catch (e) {
      toast.error(rawMessage(e));
    } finally {
      setRodando(false);
    }
  };

  if (!visivel) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAberto(true)}>Liberar crédito agora</Button>
      <Dialog open={aberto} onOpenChange={(open) => { if (!rodando) setAberto(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Liberar crédito agora</DialogTitle>
            <DialogDescription>O crédito fica disponível para o cliente agora, antes de o produto voltar. A devolução continua aberta até a conferência.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="liberar-credito-motivo">Motivo (mínimo 5 caracteres)</Label>
            <Textarea id="liberar-credito-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={rodando} onClick={() => setAberto(false)}>Voltar</Button>
            <Button disabled={motivo.trim().length < 5 || rodando} onClick={() => void confirmar()}>
              {rodando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Liberar crédito
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
