import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatError } from "@/lib/format-error";
import { fmtDataHora } from "@/lib/data";

// DEV-EXTRAVIO (09/12/2026): mercadoria perdida nos Correios antes de voltar ao CD. O banco decide as travas
// (declarar_extravio_devolucao); a edge devolucao-nf-perda transmite a NF de devolução e emite a NF de baixa por perda.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

export type EstadoExtravio = {
  status: string | null; recebido_em: string | null; fiscal_acao: string | null;
  extravio_em: string | null; extravio_motivo: string | null;
  nf_perda_status: string | null; nf_perda_numero: string | null; nf_perda_erro: string | null;
  emitente: string | null; admin: boolean;
};

export const KEY_EXTRAVIO = ["vw_devolucao_funil", "extravio"];
export const MOTIVO_MIN_EXTRAVIO = 10;

export function useExtravio(devolucaoId: string | null) {
  return useQuery({
    queryKey: [...KEY_EXTRAVIO, devolucaoId],
    enabled: !!devolucaoId,
    refetchInterval: (q) => {
      const d = q.state.data as EstadoExtravio | undefined;
      return d?.extravio_em && d.nf_perda_status !== "autorizada" && !d.nf_perda_erro ? 20_000 : false;
    },
    queryFn: async (): Promise<EstadoExtravio> => {
      const [dev, emit, adm] = await Promise.all([
        sb.from("devolucao").select("status,recebido_em,fiscal_acao,extravio_em,extravio_motivo,nf_perda_status,nf_perda_numero,nf_perda_erro").eq("id", devolucaoId).single(),
        sb.rpc("fn_devolucao_nf_emitente", { p_devolucao_id: devolucaoId }),
        sb.rpc("fn_eh_admin_devolucao"),
      ]);
      if (dev.error) throw dev.error;
      if (emit.error) throw emit.error;
      if (adm.error) throw adm.error;
      return { ...dev.data, emitente: emit.data ?? null, admin: adm.data === true } as EstadoExtravio;
    },
  });
}

export const podeDeclararExtravio = (e: EstadoExtravio | undefined) =>
  !!e && e.admin && !e.extravio_em && !e.recebido_em && !["encerrada", "cancelada"].includes(e.status ?? "")
  && e.fiscal_acao === "nf_devolucao" && e.emitente === "fetely";

export function DeclararExtravio({ devolucaoId, estado, onMudou }: { devolucaoId: string; estado: EstadoExtravio | undefined; onMudou: () => unknown }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  if (!podeDeclararExtravio(estado)) return null;
  const confirmar = async () => {
    setSalvando(true);
    try {
      const { data, error } = await sb.rpc("declarar_extravio_devolucao", { p_devolucao_id: devolucaoId, p_motivo: motivo.trim() });
      if (error) throw error;
      if (data && data.ok === false) throw new Error(data.erro ?? "O banco recusou o extravio.");
      setAberto(false); setMotivo("");
      toast.success("Extravio declarado — emitindo as NFs");
      const { data: r, error: fe } = await supabase.functions.invoke("devolucao-nf-perda", { body: { devolucao_id: devolucaoId } });
      if (fe) toast.error(`Extravio registrado, mas as NFs não saíram: ${formatError(fe)}`);
      else if (r?.ok === false) toast.error(`Extravio registrado, mas as NFs não saíram: ${r.erro ?? "erro desconhecido"}`);
      else if (r?.etapa === "concluida") toast.success(`NF de baixa por perda ${r.nf_perda_numero ?? ""} autorizada`);
      else toast.info(r?.aviso ?? "NFs em andamento — a rotina automática conclui.");
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setSalvando(false);
      await Promise.all([qc.invalidateQueries({ queryKey: KEY_EXTRAVIO }), qc.invalidateQueries({ queryKey: ["devolucao-fiscal"] }), onMudou()]);
    }
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAberto(true)}>Declarar extravio</Button>
      <Dialog open={aberto} onOpenChange={(o) => !salvando && setAberto(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Declarar extravio</DialogTitle>
            <DialogDescription>Transmite a NF de devolução, emite a NF de baixa por perda, não dá entrada no estoque e encerra a devolução.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="extravio-motivo">Motivo</Label>
            <Textarea id="extravio-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: Correios confirmaram extravio do objeto na reversa" />
            {motivo.trim().length > 0 && motivo.trim().length < MOTIVO_MIN_EXTRAVIO && <p className="text-xs text-muted-foreground">Mínimo de {MOTIVO_MIN_EXTRAVIO} caracteres.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)} disabled={salvando}>Voltar</Button>
            <Button onClick={() => void confirmar()} disabled={salvando || motivo.trim().length < MOTIVO_MIN_EXTRAVIO}>
              {salvando && <Loader2 className="h-4 w-4 animate-spin mr-1" />}Declarar extravio
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const ROTULO_PERDA: Record<string, string> = {
  pendente: "aguardando a NF de devolução autorizar", gerando: "gerando no Bling", rascunho: "criada, transmitindo",
  enviada: "transmitida, aguardando SEFAZ", autorizada: "autorizada",
};

export function NfPerdaCard({ estado }: { estado: EstadoExtravio | undefined }) {
  if (!estado?.extravio_em) return null;
  const st = estado.nf_perda_status ?? "pendente";
  const cor = estado.nf_perda_erro ? "border-destructive/40 text-destructive" : st === "autorizada" ? "text-success" : "bg-muted/30";
  return (
    <div className={`rounded-md border p-2 text-xs space-y-0.5 break-words ${cor}`}>
      <div className="font-medium">NF de baixa por perda{estado.nf_perda_numero ? ` nº ${estado.nf_perda_numero}` : ""} · {ROTULO_PERDA[st] ?? st}</div>
      <div className="text-muted-foreground">Extravio declarado em {fmtDataHora(estado.extravio_em)}{estado.extravio_motivo ? ` — ${estado.extravio_motivo}` : ""}</div>
      {estado.nf_perda_erro && <div className="whitespace-pre-wrap">{estado.nf_perda_erro}</div>}
    </div>
  );
}
