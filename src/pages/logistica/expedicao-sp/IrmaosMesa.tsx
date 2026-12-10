// DESPACHAR-JUNTO (10/12/2026): pedidos da mesma cliente numa caixa só na Mesa SP.
// Quem decide quem é irmão e o que pode ir junto é o banco (vw_pedido_irmao_expedicao
// e fn_mesa_sp_*); aqui só se mostra e dispara.
import { createContext, useContext, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Selo } from "@/components/ui/selo";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SeloMesmaCliente } from "@/components/pedidos/SeloMesmaCliente";
import { CHAVE_IRMAOS_EXPEDICAO } from "@/hooks/pedidos/useIrmaosExpedicao";
import { irmaosNaCaixa, type GrupoIrmaos } from "@/lib/pedidos/irmaosExpedicao";
import { formatError } from "@/lib/format-error";
import { useDocumentosMesa } from "./useMesaSp";

export interface IrmaosMesaValor {
  mapa: Map<string, GrupoIrmaos>;
  rotulos: Map<string, string>;
  abrir: (pedidoId: string) => void;
}
export const IrmaosMesaContext = createContext<IrmaosMesaValor | null>(null);
const useIrmaosMesa = () => useContext(IrmaosMesaContext);

/** Selos do card da bancada: mesma cliente e "vai na caixa do …". */
export function SeloIrmaoMesa({ pedidoId }: { pedidoId: string }) {
  const ctx = useIrmaosMesa();
  const g = ctx?.mapa.get(pedidoId);
  if (!g) return null;
  return (
    <>
      <SeloMesmaCliente grupo={g} rotulosEtapa={ctx!.rotulos} onAbrir={ctx!.abrir} />
      {g.junto_com_guia_externo && <Selo estado="info">vai na caixa do {g.junto_com_guia_externo}</Selo>}
    </>
  );
}

function useDesfazerConjunto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { p_pedido_id: string; p_motivo: string }) => {
      const { error } = await supabase.rpc("fn_mesa_sp_desfazer_conjunto" as never, args as never);
      if (error) throw new Error(formatError(error));
    },
    onSuccess: async () => {
      toast.success("Despacho conjunto desfeito — o pedido voltou para a Embalagem.");
      await Promise.all([qc.invalidateQueries({ queryKey: ["mesa-sp"] }), qc.invalidateQueries({ queryKey: CHAVE_IRMAOS_EXPEDICAO })]);
    },
    onError: (e) => toast.error(formatError(e)),
  });
}

function DanfesIrmao({ pedidoId, idExterno }: { pedidoId: string; idExterno: string }) {
  const docsQ = useDocumentosMesa(pedidoId);
  const nfs = (docsQ.data ?? []).filter((d) => d.tipo === "nf");
  if (docsQ.isLoading) return <span className="text-xs text-muted-foreground">{idExterno}: lendo documentos…</span>;
  if (docsQ.error) return <span className="text-xs text-destructive">{idExterno}: {formatError(docsQ.error)}</span>;
  if (nfs.length === 0 || nfs.every((d) => !d.url)) return <span className="text-xs text-warning-strong">{idExterno}: NF ainda não autorizada</span>;
  return (
    <>
      {nfs.filter((d) => d.url).map((d) => (
        <Button key={d.documento_id} size="sm" variant="outline" asChild>
          <a href={d.url!} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />DANFE {idExterno}</a>
        </Button>
      ))}
    </>
  );
}

/** Faixa do pedido selecionado: irmãos, caixa conjunta, DANFE dos irmãos e desfazer. */
export function PainelIrmaosMesa({ pedidoId, etapa, bloqueado }: { pedidoId: string; etapa: string | null; bloqueado: boolean }) {
  const ctx = useIrmaosMesa();
  const desfazer = useDesfazerConjunto();
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const g = ctx?.mapa.get(pedidoId);
  if (!g) return null;
  const naCaixa = irmaosNaCaixa(g, pedidoId);
  const ehIrmaoJunto = !!g.junto_com_guia_id;
  if (!ehIrmaoJunto && naCaixa.length === 0 && etapa === "embalagem") return null; // a Embalagem já mostra os irmãos
  return (
    <div className="space-y-2 rounded-md border border-info/40 bg-info/10 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <SeloMesmaCliente grupo={g} rotulosEtapa={ctx!.rotulos} onAbrir={ctx!.abrir} />
        {ehIrmaoJunto && <span>Vai na caixa do <button type="button" className="underline" onClick={() => ctx!.abrir(g.junto_com_guia_id!)}>{g.junto_com_guia_externo}</button> — documentos e despacho seguem pelo guia.</span>}
        {naCaixa.length > 0 && <span>Leva também: {naCaixa.map((i) => i.id_externo).join(", ")} (1 caixa, 1 etiqueta).</span>}
      </div>
      {naCaixa.length > 0 && (etapa === "documentos" || etapa === "despacho") && (
        <div className="flex flex-wrap items-center gap-2">
          {naCaixa.map((i) => <DanfesIrmao key={i.pedido_id} pedidoId={i.pedido_id} idExterno={i.id_externo} />)}
        </div>
      )}
      {(ehIrmaoJunto || naCaixa.length > 0) && (
        <Button size="sm" variant="outline" disabled={bloqueado || desfazer.isPending} onClick={() => setAberto(true)}>
          <Undo2 aria-hidden="true" />Desfazer despacho conjunto
        </Button>
      )}
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desfazer despacho conjunto</DialogTitle>
            <DialogDescription>{ehIrmaoJunto ? "Este pedido" : "Os pedidos da caixa"} volta(m) para a Embalagem. Só vale antes do despacho.</DialogDescription>
          </DialogHeader>
          <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo" aria-label="Motivo" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
            <Button disabled={!motivo.trim() || desfazer.isPending}
              onClick={() => desfazer.mutate({ p_pedido_id: pedidoId, p_motivo: motivo.trim() }, { onSuccess: () => { setAberto(false); setMotivo(""); } })}>
              {desfazer.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}Desfazer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
