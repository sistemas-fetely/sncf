import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError, rawMessage } from "@/lib/format-error";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { mensagemResultadoTrocaCd, type ResultadoTrocaCd } from "@/lib/pedidos/trocaCd";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { ParceiroBusca, buscarParceiros } from "@/components/parceiros/ParceiroBusca";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AvisoPosDescidaTrocaCd } from "@/components/pedidos/TrocaCdAvisos";
import { useTrocaCdEstado } from "@/components/pedidos/useTrocaCdEstado";
import { invalidarVendaDireta } from "./queryKeys";
import { argsTrocaCdVD, exigeTransportadoraVD, podeConfirmarTrocaCdVD, type PedidoTrocaCdVD } from "./trocarCdVD";

export function TrocarCdVDDialog({ pedido, onClose }: { pedido: PedidoTrocaCdVD; onClose: () => void }) {
  const qc = useQueryClient();
  const [centro, setCentro] = useState("");
  const [transportadora, setTransportadora] = useState("");
  const [motivo, setMotivo] = useState("");
  const estadoQ = useTrocaCdEstado(pedido.id);
  const opcoes = useQuery({
    queryKey: ["vd-trocar-cd-opcoes"],
    queryFn: async () => {
      const braspress = await buscarParceiros({ q: "braspress", tipo: "transportadora", com_bling: true, limite: 1 });
      return { braspressId: braspress[0]?.id ?? "" };
    },
  });

  useEffect(() => {
    const destinos = estadoQ.data?.destinos ?? [];
    if (!destinos.length) return;
    setCentro((atual) => destinos.some((c) => c.codigo === atual) ? atual : destinos.find((c) => c.codigo === "XPM-SC")?.codigo ?? destinos[0].codigo);
  }, [estadoQ.data]);
  useEffect(() => {
    if (opcoes.data) setTransportadora((atual) => atual || opcoes.data.braspressId);
  }, [opcoes.data]);
  useEffect(() => { if (estadoQ.error) toast.error(formatError(estadoQ.error)); }, [estadoQ.error]);
  useEffect(() => { if (opcoes.error) toast.error(rawMessage(opcoes.error)); }, [opcoes.error]);

  const trocar = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("fn_pedido_trocar_cd" as never, argsTrocaCdVD(pedido.id, centro, motivo, transportadora) as never);
      if (error) throw error;
      const resultado = data as unknown as ResultadoTrocaCd | null;
      if (resultado?.ok === false) throw new Error(resultado.erro ?? "Não foi possível trocar o CD.");
      const mensagem = mensagemResultadoTrocaCd(resultado ?? {}, centro);
      if (!mensagem) throw new Error("A troca de CD retornou um resultado não reconhecido.");
      return { resultado: resultado ?? {}, mensagem };
    },
    onSuccess: async ({ mensagem }) => {
      toast.success(mensagem, { duration: 10000 });
      await Promise.all([invalidarVendaDireta(qc), invalidarPedido(qc, pedido.id), qc.invalidateQueries({ queryKey: ["vd-gestao-cd-pedido"] })]);
      onClose();
    },
    onError: (erro) => toast.error(formatError(erro)),
  });

  const obrigatoria = exigeTransportadoraVD(pedido.modal);
  const habilitado = estadoQ.isSuccess && estadoQ.data.pode && opcoes.isSuccess && podeConfirmarTrocaCdVD(centro, motivo, pedido.modal, transportadora) && !trocar.isPending;
  const carregando = estadoQ.isPending || opcoes.isPending;
  const erro = estadoQ.error ?? opcoes.error;

  return <Dialog open onOpenChange={(aberto) => { if (!aberto && !trocar.isPending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[480px]">
      <DialogHeader><DialogTitle>Trocar CD — {pedido.id_externo}</DialogTitle><DialogDescription>CD atual: {estadoQ.data?.cd_atual ?? "carregando…"}</DialogDescription></DialogHeader>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (habilitado) trocar.mutate(); }}>
        {carregando && <Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando opções" />}
        {erro && <div className="space-y-2"><p className="text-sm text-destructive">{formatError(erro)}</p><Button type="button" variant="outline" onClick={() => { void estadoQ.refetch(); void opcoes.refetch(); }}>Tentar novamente</Button></div>}
        <AvisoPosDescidaTrocaCd estado={estadoQ.data} />
        <div className="space-y-1"><Label htmlFor="vd-troca-cd">Sai de *</Label>
          <Select value={centro} onValueChange={setCentro} disabled={!estadoQ.isSuccess || trocar.isPending}>
            <SelectTrigger id="vd-troca-cd"><SelectValue placeholder="Selecione o CD" /></SelectTrigger>
            <SelectContent>{estadoQ.data?.destinos.map((c) => <SelectItem key={c.codigo} value={c.codigo}>{c.rotulo || c.codigo}</SelectItem>)}</SelectContent>
          </Select>
          {estadoQ.isSuccess && !estadoQ.data.destinos.length && <p className="text-sm text-muted-foreground">Nenhum CD de destino disponível.</p>}
        </div>
        <div className="space-y-1"><Label htmlFor="vd-troca-transportadora">Transportadora{obrigatoria ? " *" : ""}</Label>
          <ParceiroBusca id="vd-troca-transportadora" tipo="transportadora" comBling permitirLimpar value={transportadora || null}
            onChange={(id) => setTransportadora(id ?? "")} placeholder="Sem transportadora selecionada"
            rotulo={(t) => t.razao_social || t.nome_fantasia || "(sem nome)"} disabled={!opcoes.isSuccess || trocar.isPending} />
          {obrigatoria && <p className="text-sm text-muted-foreground">Retirada no Site SP vira entrega pela transportadora no endereço do cadastro do cliente.</p>}
        </div>
        <p className="text-sm text-muted-foreground">Frete por conta da Fetely — o total do pedido não muda.</p>
        <div className="space-y-1"><Label htmlFor="vd-troca-motivo">Motivo *</Label><Textarea id="vd-troca-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} required minLength={3} disabled={trocar.isPending} /></div>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={trocar.isPending}>Cancelar</Button><Button type="submit" disabled={!habilitado}>{trocar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Trocar CD</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
