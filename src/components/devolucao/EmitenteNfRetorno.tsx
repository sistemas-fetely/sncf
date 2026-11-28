// Emitente da NF de retorno: a regra e a possibilidade de trocar vêm das RPCs prontas do banco.
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { rawMessage } from "@/lib/format-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

type Emitente = "cliente" | "fetely";
type EmitenteInfo = {
  emitente: Emitente; sugerido: Emitente; porque: string; manual: boolean;
  motivo: string | null; em: string | null; por_nome: string | null; pode_trocar: boolean;
};
const sb = supabase as unknown as SupabaseClient;
const rotulo = (emitente: Emitente) => emitente === "cliente" ? "Cliente" : "Fetely";

export function motivoEmitenteValido(escolhido: Emitente, sugerido: Emitente, motivo: string) {
  return escolhido === sugerido || motivo.trim().length >= 5;
}

function dataTroca(em: string | null) {
  if (!em || Number.isNaN(new Date(em).getTime())) return "—";
  return new Date(em).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  }).replace(",", "");
}

export function EmitenteNfRetorno({ devolucaoId, onMudou }: { devolucaoId: string; onMudou?: () => void | Promise<void> }) {
  const qc = useQueryClient();
  const campoId = useId();
  const queryKey = ["devolucao", "nf-emitente", devolucaoId];
  const [aberto, setAberto] = useState(false);
  const [escolhido, setEscolhido] = useState<Emitente>("cliente");
  const [motivo, setMotivo] = useState("");
  const infoQ = useQuery({
    queryKey,
    queryFn: async (): Promise<EmitenteInfo> => {
      const { data, error } = await sb.rpc("fn_devolucao_nf_emitente_info", { p_devolucao_id: devolucaoId });
      if (error) throw error;
      if (!data || !["cliente", "fetely"].includes(data.emitente) || !["cliente", "fetely"].includes(data.sugerido)) {
        throw new Error("Não foi possível ler quem emite a NF de retorno.");
      }
      return data as EmitenteInfo;
    },
  });
  const info = infoQ.data;
  const salvar = useMutation({
    mutationFn: async () => {
      if (!info?.pode_trocar) throw new Error("Não é possível trocar o emitente desta devolução.");
      if (!motivoEmitenteValido(escolhido, info.sugerido, motivo)) throw new Error("Informe o motivo da troca (mínimo 5 caracteres).");
      const { data, error } = await sb.rpc("fn_devolucao_definir_emitente", {
        p_devolucao_id: devolucaoId, p_emitente: escolhido, p_motivo: motivo.trim(),
      });
      if (error) throw error;
      if (data?.ok !== true) throw new Error(data?.erro ?? "O banco recusou a troca do emitente.");
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey }),
        qc.invalidateQueries({ queryKey: ["pode-gerar-nf", devolucaoId] }),
        qc.invalidateQueries({ queryKey: ["vw_devolucao_funil"] }),
      ]);
      await onMudou?.();
      setAberto(false);
      toast.success("Emitente da NF de retorno atualizado.");
    },
  });

  if (infoQ.isError) return <p role="alert" className="text-sm text-destructive">{rawMessage(infoQ.error)}</p>;
  if (!info) return <p className="text-sm text-muted-foreground">Carregando emitente da NF de retorno…</p>;
  const exigeMotivo = escolhido !== info.sugerido;

  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>Quem emite a NF de retorno: <strong>{rotulo(info.emitente)}</strong></span>
        {info.pode_trocar && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { setEscolhido(info.emitente); setMotivo(info.motivo ?? ""); setAberto(true); }}>Trocar</Button>}
      </div>
      <p className="text-xs text-muted-foreground break-words">{info.manual
        ? `Trocado por ${info.por_nome ?? "—"} em ${dataTroca(info.em)} — ${info.motivo ?? "—"} (regra sugeria ${rotulo(info.sugerido)})`
        : `Pela regra: ${info.porque}`}</p>
      <Dialog open={aberto} onOpenChange={(v) => { if (!salvar.isPending) setAberto(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quem emite a NF de retorno</DialogTitle>
            <DialogDescription>Pela regra: {info.porque}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); try { await salvar.mutateAsync(); } catch (erro) { toast.error(rawMessage(erro)); } }}>
            <RadioGroup value={escolhido} disabled={salvar.isPending || !info.pode_trocar} onValueChange={(v) => { if (v === "cliente" || v === "fetely") setEscolhido(v); }} aria-label="Emitente">
              {(["cliente", "fetely"] as const).map((v) => <div key={v} className="flex items-center gap-2"><RadioGroupItem value={v} id={`${campoId}-${v}`} /><Label htmlFor={`${campoId}-${v}`}>{rotulo(v)}</Label></div>)}
            </RadioGroup>
            <div className="space-y-2">
              <Label htmlFor={`${campoId}-motivo`}>Motivo{exigeMotivo ? " (obrigatório)" : ""}</Label>
              <Textarea id={`${campoId}-motivo`} value={motivo} onChange={(e) => setMotivo(e.target.value)} required={exigeMotivo} minLength={exigeMotivo ? 5 : undefined} disabled={salvar.isPending} />
            </div>
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" disabled={salvar.isPending} onClick={() => setAberto(false)}>Cancelar</Button>
              <Button type="submit" size="sm" disabled={salvar.isPending || !info.pode_trocar || !motivoEmitenteValido(escolhido, info.sugerido, motivo)}>{salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}