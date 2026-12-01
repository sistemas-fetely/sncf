import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { formatBRL } from "@/lib/format-currency";
import { conferirRespostaAcordo, lerAcordos } from "./acordos";
import { tituloPodeAbaterComAcordo, validarQuitacaoAcordo, type TituloAcordo } from "./acordoComplemento";

type TituloParaAbatimento = Pick<TituloAcordo, "titulo_id" | "numero_titulo" | "status" | "saldo_a_receber">;

export function BotaoAbaterComAcordo({ parceiroId, titulo }: { parceiroId: string; titulo: TituloParaAbatimento }) {
  const qc = useQueryClient();
  const { permitido } = usePermissaoAcaoOuSuperAdmin("acao.consignado_contrato_gerir");
  const [aberto, setAberto] = useState(false);
  const [acordoId, setAcordoId] = useState("");
  const saldo = Number(titulo.saldo_a_receber ?? 0);
  const [valor, setValor] = useState(String(saldo));
  const [descricao, setDescricao] = useState("");
  const q = useQuery({
    queryKey: ["consignado-acordos", parceiroId],
    enabled: aberto,
    queryFn: () => lerAcordos(parceiroId),
  });
  const ativos = (q.data ?? []).filter(a => a.status === "ativo");
  const selecionado = ativos.find(a => a.acordo_id === acordoId)
    ?? ativos.find(a => Number(a.teto_disponivel) > 0)
    ?? ativos[0]
    ?? null;
  const erroValor = selecionado ? validarQuitacaoAcordo(Number(valor), saldo, Number(selecionado.teto_disponivel)) : null;

  useEffect(() => {
    if (!aberto) return;
    setAcordoId("");
    setValor(String(saldo));
    setDescricao("");
  }, [aberto, saldo]);

  const abater = useMutation({
    mutationFn: async () => {
      if (!permitido) throw new Error("Sem permissão para abater títulos com acordo.");
      if (!tituloPodeAbaterComAcordo(titulo)) throw new Error("Só títulos abertos com saldo podem receber abatimento.");
      if (!selecionado) throw new Error("Escolha um acordo ativo.");
      const erro = validarQuitacaoAcordo(Number(valor), saldo, Number(selecionado.teto_disponivel));
      if (erro) throw new Error(erro);
      const { data, error } = await (supabase as any).rpc("fn_consignado_titulo_quitar_acordo", {
        p_titulo_id: titulo.titulo_id,
        p_acordo_id: selecionado.acordo_id,
        p_valor: Number(valor),
        p_descricao: descricao.trim() || null,
      });
      if (error) throw new Error(error.message);
      conferirRespostaAcordo(data);
      return data as { titulo: string; valor_abatido: number; saldo_depois: number };
    },
    onSuccess: async d => {
      await qc.invalidateQueries();
      toast.success(`${d.titulo} abatido em ${formatBRL(d.valor_abatido)} · saldo ${formatBRL(d.saldo_depois)}`);
      setAberto(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!tituloPodeAbaterComAcordo(titulo)) return null;
  return <>
    <Button type="button" size="sm" variant="outline" className="h-auto whitespace-normal" disabled={!permitido} onClick={() => setAberto(true)}>Abater com acordo</Button>
    <Dialog open={aberto} onOpenChange={v => { if (!v && !abater.isPending) setAberto(false); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Abater com acordo</DialogTitle>
          <DialogDescription>{titulo.numero_titulo ?? "Título"} · saldo {formatBRL(saldo)}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); abater.mutate(); }}>
          {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : q.isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !ativos.length ? <p className="text-sm text-muted-foreground">Nenhum acordo ativo para este parceiro.</p> : <>
            <div className="space-y-1">
              <Label>Acordo ativo</Label>
              <Select value={selecionado?.acordo_id ?? ""} onValueChange={setAcordoId}>
                <SelectTrigger aria-label="Acordo ativo" className="h-auto min-h-10 whitespace-normal text-left"><SelectValue placeholder="— escolher —" /></SelectTrigger>
                <SelectContent>{ativos.map(a => <SelectItem key={a.acordo_id} value={a.acordo_id} disabled={Number(a.teto_disponivel) <= 0} className="whitespace-normal">{a.descricao} · disponível {formatBRL(a.teto_disponivel)}</SelectItem>)}</SelectContent>
              </Select>
              {selecionado && <p className="text-xs text-muted-foreground">Teto disponível: <strong className="tabular-nums">{formatBRL(selecionado.teto_disponivel)}</strong></p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`abatimento-acordo-valor-${titulo.titulo_id}`}>Valor (R$)</Label>
              <Input id={`abatimento-acordo-valor-${titulo.titulo_id}`} type="number" min="0.01" step="0.01" max={selecionado ? Math.min(saldo, Number(selecionado.teto_disponivel)) : saldo} value={valor} onChange={e => setValor(e.target.value)} required />
              {erroValor && <p role="alert" className="text-xs text-destructive">{erroValor}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`abatimento-acordo-descricao-${titulo.titulo_id}`}>Descrição (opcional)</Label>
              <Textarea id={`abatimento-acordo-descricao-${titulo.titulo_id}`} value={descricao} onChange={e => setDescricao(e.target.value)} />
            </div>
          </>}
          {abater.isError && <p role="alert" className="text-sm text-destructive">{abater.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={abater.isPending} onClick={() => setAberto(false)}>Cancelar</Button>
            <Button type="submit" disabled={!permitido || !selecionado || !!erroValor || abater.isPending}>{abater.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Confirmar abatimento</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
