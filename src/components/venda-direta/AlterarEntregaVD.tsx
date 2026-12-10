import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Route } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import {
  enderecoParaGravar, modosTrocaEntrega, podeConfirmarTrocaEntrega, soDigitosCep,
  type EnderecoVD, type ModoEntregaVD,
} from "@/lib/pedidos/trocarEntregaVD";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useFreteVendaDireta } from "./EntregaVendaDireta";
import { invalidarVendaDireta } from "./queryKeys";

const sb = supabase as any;

export interface PedidoTrocaEntregaVD { id: string; id_externo: string | null; modal: string | null; cliente_id?: string | null; valor_liquido: number | null }
type Campo = { pode: boolean; motivo: string | null } | null | undefined;

/** Botão da porta vd_trocar_entrega: some (ícone) ou desabilita (texto) com o motivo do banco. */
export function BotaoAlterarEntregaVD({ campo, onAbrir, variante = "botao" }: { campo: Campo; onAbrir: () => void; variante?: "botao" | "icone" }) {
  if (variante === "icone") {
    if (!campo?.pode) return null;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Alterar entrega" onClick={onAbrir}><Route className="h-4 w-4" /></Button>
        </TooltipTrigger>
        <TooltipContent>Alterar entrega</TooltipContent>
      </Tooltip>
    );
  }
  const dica = !campo ? "Verificando a janela…" : campo.pode ? "Alterar entrega" : campo.motivo ?? "Alteração de entrega indisponível.";
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={campo?.pode ? -1 : 0}>
            <Button size="sm" variant="outline" disabled={!campo?.pode} onClick={onAbrir}><Route className="mr-1 h-3.5 w-3.5" />Alterar entrega</Button>
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{dica}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function AlterarEntregaVDDialog({ pedido, onClose }: { pedido: PedidoTrocaEntregaVD; onClose: () => void }) {
  const qc = useQueryClient();
  const [modoSel, setModoSel] = useState("");
  const [motivo, setMotivo] = useState("");
  const [end, setEnd] = useState<EnderecoVD | null>(null);
  const [editado, setEditado] = useState(false);

  const modosQ = useQuery({
    queryKey: ["vd-trocar-entrega-modos"],
    queryFn: async (): Promise<ModoEntregaVD[]> => {
      const [m, e] = await Promise.all([
        sb.from("vd_modo_modal").select("modo, modal_codigo"),
        sb.from("b2c_modal_entrega").select("codigo, nome, sem_despacho, ativo"),
      ]);
      if (m.error) throw m.error;
      if (e.error) throw e.error;
      const porCod = new Map((e.data ?? []).filter((x: any) => x.ativo).map((x: any) => [x.codigo, x]));
      return modosTrocaEntrega((m.data ?? []).filter((x: any) => porCod.has(x.modal_codigo)).map((x: any) => {
        const me: any = porCod.get(x.modal_codigo);
        return { modo: x.modo, modal_codigo: x.modal_codigo, nome: x.modo.startsWith("sedex") || x.modo === "pac" ? `${me.nome} · ${x.modo.toUpperCase().replace("_", " ")}` : me.nome, sem_despacho: !!me.sem_despacho };
      }));
    },
  });
  const cadastroQ = useQuery({
    queryKey: ["vd-trocar-entrega-cadastro", pedido.cliente_id],
    enabled: !!pedido.cliente_id,
    queryFn: async (): Promise<EnderecoVD | null> => {
      const { data, error } = await sb.from("parceiros_comerciais").select("cep, logradouro, numero, endereco_complemento, bairro, cidade, uf").eq("id", pedido.cliente_id).maybeSingle();
      if (error) throw error;
      return data ? { cep: data.cep, logradouro: data.logradouro, numero: data.numero, complemento: data.endereco_complemento, bairro: data.bairro, cidade: data.cidade, uf: data.uf } : null;
    },
  });
  useEffect(() => { if (cadastroQ.data && !editado) setEnd(cadastroQ.data); }, [cadastroQ.data, editado]);
  const itensQ = useQuery({
    queryKey: ["vd-trocar-entrega-itens", pedido.id],
    queryFn: async () => {
      const { data, error } = await sb.from("pedido_itens").select("sku, quantidade").eq("pedido_id", pedido.id);
      if (error) throw error;
      return ((data ?? []) as { sku: string; quantidade: number }[]).map((i) => ({ sku: i.sku, quantidade: Number(i.quantidade) }));
    },
  });

  const modo = modosQ.data?.find((m) => m.modo === modoSel) ?? null;
  const correios = modo?.modal_codigo === "CORREIOS";
  const frete = useFreteVendaDireta(correios ? soDigitosCep(end?.cep) : "", correios ? itensQ.data ?? [] : []);
  const endGravar = enderecoParaGravar(modo, end, editado);
  const chaveEnd = JSON.stringify(endGravar);

  const simQ = useQuery({
    queryKey: ["vd-trocar-entrega-sim", pedido.id, modoSel, chaveEnd, correios && !frete.cotando],
    enabled: !!modo && (!correios || !frete.cotando),
    retry: false,
    queryFn: async () => {
      const cotacao = correios ? await frete.cotacaoIdValida() : null;
      const { data, error } = await sb.rpc("vd_trocar_entrega", { p_pedido_id: pedido.id, p_modo: modoSel, p_endereco: endGravar, p_motivo: null, p_cotacao_id: cotacao, p_simular: true });
      if (error) throw error;
      return { ...(data as { custo: number | null; prazo_dias: number | null; valor_liquido: number }), cotacao };
    },
  });

  const salvar = useMutation({
    mutationFn: async () => {
      const { data, error } = await sb.rpc("vd_trocar_entrega", { p_pedido_id: pedido.id, p_modo: modoSel, p_endereco: endGravar, p_motivo: motivo.trim(), p_cotacao_id: simQ.data?.cotacao ?? null });
      if (error) throw error;
      if (data?.ok !== true) throw new Error("O banco não confirmou a troca de entrega.");
      return data;
    },
    onSuccess: async () => {
      await Promise.all([invalidarVendaDireta(qc), invalidarPedido(qc, pedido.id)]);
      toast.success("Entrega alterada. A Expedição recebeu o aviso e precisa dar ciente.");
      onClose();
    },
    onError: (e) => toast.error(formatError(e)),
  });

  const pode = podeConfirmarTrocaEntrega({ modo, modoAtual: pedido.modal, motivo, endereco: end, simulacaoOk: simQ.isSuccess });
  const setCampo = (k: keyof EnderecoVD, v: string) => { setEditado(true); setEnd((e) => ({ ...(e ?? {}), [k]: v })); };
  const campos: [keyof EnderecoVD, string][] = useMemo(() => [["cep", "CEP"], ["logradouro", "Logradouro"], ["numero", "Número"], ["complemento", "Complemento"], ["bairro", "Bairro"], ["cidade", "Cidade"], ["uf", "UF"]], []);

  return (
    <Dialog open onOpenChange={(v) => !v && !salvar.isPending && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Alterar entrega · {pedido.id_externo}</DialogTitle>
          <DialogDescription>O total do pedido não muda — o frete fica absorvido pela Fetely. A Expedição recebe o aviso na instrução.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <Label>Modo de entrega</Label>
            {modosQ.isError ? <p className="text-destructive">{formatError(modosQ.error)}</p> : (
              <Select value={modoSel} onValueChange={setModoSel}>
                <SelectTrigger><SelectValue placeholder={modosQ.isLoading ? "Carregando…" : "Escolha o modo"} /></SelectTrigger>
                <SelectContent>{(modosQ.data ?? []).map((m) => <SelectItem key={m.modo} value={m.modo} disabled={m.modo === pedido.modal && m.sem_despacho}>{m.nome}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </div>
          {modo && !modo.sem_despacho && (
            <div className="space-y-1">
              <Label>Endereço de entrega {editado ? "" : "(do cadastro do cliente)"}</Label>
              {cadastroQ.isError && <p className="text-destructive">{formatError(cadastroQ.error)}</p>}
              <div className="grid grid-cols-2 gap-2">
                {campos.map(([k, rot]) => (
                  <Input key={k} aria-label={rot} placeholder={rot} value={(end?.[k] as string) ?? ""} onChange={(e) => setCampo(k, e.target.value)}
                    className={k === "logradouro" ? "col-span-2" : undefined} />
                ))}
              </div>
            </div>
          )}
          {modo && (
            <div className="rounded-md border bg-muted/40 p-3">
              {(simQ.isFetching || (correios && frete.cotando)) ? <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cotando…</p>
                : simQ.isError ? <p className="text-destructive">{formatError(simQ.error)}</p>
                : simQ.data ? <>
                  <p>Custo do frete: <span className="tabular-nums">{formatBRL(simQ.data.custo ?? 0)}</span>{simQ.data.prazo_dias != null && <> · prazo {simQ.data.prazo_dias} dia(s)</>}</p>
                  <p className="text-xs text-muted-foreground">Total do pedido continua <span className="tabular-nums">{formatBRL(simQ.data.valor_liquido)}</span> — frete absorvido pela Fetely.</p>
                </> : null}
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="motivo-entrega">Motivo (obrigatório)</Label>
            <Textarea id="motivo-entrega" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: cliente pediu entrega em casa" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={salvar.isPending} onClick={onClose}>Cancelar</Button>
          <Button disabled={!pode || salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Confirmar troca</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
