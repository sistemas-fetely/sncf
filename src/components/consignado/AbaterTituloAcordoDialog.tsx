import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { conferirRespostaAcordo, lerListaConsignado } from "./acordos";
import { titulosAceAbertos, type TituloAcordo } from "./acordoComplemento";

export function AbaterTituloAcordoDialog({ parceiroId, lancamento, fechar }: {
  parceiroId: string; lancamento: { id: string; descricao: string; valor: number; status: string } | null; fechar: () => void;
}) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.consignado_contrato_gerir");
  const [tituloId, setTituloId] = useState("");
  useEffect(() => setTituloId(""), [lancamento?.id]);
  const q = useQuery({
    queryKey: ["consignado-acordo-titulos-abertos", parceiroId], enabled: !!lancamento,
    queryFn: async () => {
      const titulos = await lerListaConsignado<TituloAcordo>((inicio, fim) => (supabase as any)
        .from("vw_titulo_estado").select("titulo_id,pedido_id,parceiro_id,status,numero_titulo,vencimento,valor,saldo_a_receber")
        .eq("parceiro_id", parceiroId).eq("status", "aberto").order("vencimento", { nullsFirst: false }).order("titulo_id").range(inicio, fim));
      const ids = [...new Set(titulos.map(t => t.pedido_id).filter(Boolean))];
      const pedidos: { id: string; id_externo: string | null }[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("pedidos").select("id,id_externo").in("id", ids.slice(i, i + 200)).like("id_externo", "ACE-%").order("id").range(0, 199);
        if (error) throw new Error(error.message);
        pedidos.push(...(data ?? []));
      }
      return titulosAceAbertos(titulos, pedidos, parceiroId);
    },
  });
  const selecionado = q.data?.find(t => t.titulo_id === tituloId);
  const abater = useMutation({
    mutationFn: async () => {
      if (!permitido || !lancamento || lancamento.status !== "lancado") throw new Error("Só lançamentos em aberto podem abater.");
      if (!selecionado) throw new Error("Escolha um título de acerto aberto.");
      const { data, error } = await (supabase as any).rpc("fn_consignado_acordo_abater_titulo", { p_lancamento_id: lancamento.id, p_titulo_id: selecionado.titulo_id });
      if (error) throw new Error(error.message);
      conferirRespostaAcordo(data);
      return data as { titulo: string; valor_abatido: number; saldo_antes: number; saldo_depois: number };
    },
    onSuccess: async d => { await qc.invalidateQueries(); toast.success(`Abatimento de ${formatBRL(d.valor_abatido)} no título ${d.titulo}`, { description: `Saldo: ${formatBRL(d.saldo_antes)} → ${formatBRL(d.saldo_depois)}` }); fechar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return <Dialog open={!!lancamento} onOpenChange={v => { if (!v && !abater.isPending) fechar(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
    <DialogHeader><DialogTitle>Abater em título</DialogTitle><DialogDescription>{lancamento?.descricao} · {formatBRL(lancamento?.valor)}</DialogDescription></DialogHeader>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : q.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !q.data?.length ? <p className="text-sm text-muted-foreground">Nenhum título de acerto aberto para este parceiro.</p> : <div className="space-y-2">
      <Label>Título aberto</Label><Select value={tituloId} onValueChange={setTituloId}><SelectTrigger aria-label="Título aberto" className="h-auto min-h-10 whitespace-normal text-left"><SelectValue placeholder="— escolher —" /></SelectTrigger><SelectContent>{q.data.map(t => <SelectItem key={t.titulo_id} value={t.titulo_id} className="whitespace-normal">{t.numero_titulo ?? "—"} · {formatDateBR(t.vencimento)} · Valor {formatBRL(t.valor)} · Saldo {formatBRL(t.saldo_a_receber)}</SelectItem>)}</SelectContent></Select>
      {selecionado && <p className="text-sm tabular-nums">Saldo atual: <strong>{formatBRL(selecionado.saldo_a_receber)}</strong></p>}
    </div>}
    <DialogFooter><Button variant="outline" disabled={abater.isPending} onClick={fechar}>Cancelar</Button><Button disabled={!permitido || !selecionado || abater.isPending} onClick={() => abater.mutate()}>{abater.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Abater em título</Button></DialogFooter>
  </DialogContent></Dialog>;
}