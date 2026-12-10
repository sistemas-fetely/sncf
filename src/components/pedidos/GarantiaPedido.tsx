import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { formatBRL, formatDateBR } from "@/lib/format-currency";
import { rawMessage } from "@/lib/format-error";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";

/** DEV-REPOSICAO-GARANTIA: caso da esteira (vw_garantia_caso). O banco decide; a tela só registra os fatos humanos. */
export interface GarantiaCaso {
  id: string; pedido_origem_id: string; origem_id_externo: string | null; pedido_reposicao_id: string; reposicao_id_externo: string | null;
  canal: string; motivo_nome: string | null; variacao: "nao_recebeu" | "avariado_errado"; status: "aberto" | "duplicado" | "indenizacao" | "encerrado";
  reposicao_entregue_em: string | null; contestacao_protocolo: string | null; contestacao_resposta: "extravio" | "entrega_confirmada" | null;
  cliente_recebeu_dois_em: string | null; recolhimento_modo: string | null; indenizacao_resultado: string | null; indenizacao_valor: number | null;
  desfecho: string | null; devolucao_id: string | null; devolucao_numero: string | null; passo_atual: string | null; criado_em: string;
  motivo_codigo: string | null; encerrado_em: string | null; cliente_nome: string | null; passo_area: string | null; passo_prazo: string | null;
  passo_atrasado: boolean; vigia_dias_restantes: number | null; custo_concessao: number | null;
}

export const CHAVE_GARANTIA = "garantia-caso";
const CHAVE = CHAVE_GARANTIA;
export const VARIACAO: Record<string, string> = { nao_recebeu: "Cliente não recebeu", avariado_errado: "Recebeu avariado ou errado" };
export const DESFECHO: Record<string, string> = {
  duplicado_recolhido: "Duplicado recolhido", original_retornou: "Original voltou ao remetente",
  extravio_indenizado: "Extravio indenizado", extravio_negado: "Extravio com indenização negada",
};

const sb = supabase as unknown as { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any };

export async function lerCasos(filtro: string | null): Promise<GarantiaCaso[]> {
  const { data, error } = await (filtro ? sb.from("vw_garantia_caso").select("*").or(filtro) : sb.from("vw_garantia_caso").select("*")).order("criado_em", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as GarantiaCaso[];
}

type Acao = "resposta" | "recebeu_dois" | "recolher" | "indenizacao";

function AcaoGarantia({ caso, acao, onFechar }: { caso: GarantiaCaso; acao: Acao; onFechar: () => void }) {
  const qc = useQueryClient();
  const [opcao, setOpcao] = useState(acao === "resposta" ? "extravio" : acao === "recolher" ? "retirada" : "recebida");
  const [nota, setNota] = useState("");
  const [valor, setValor] = useState("");
  const m = useMutation({
    mutationFn: async () => {
      const chamada =
        acao === "resposta" ? sb.rpc("garantia_registrar_resposta_correios", { p_caso_id: caso.id, p_resposta: opcao, p_nota: nota.trim() || null })
        : acao === "recebeu_dois" ? sb.rpc("garantia_cliente_recebeu_os_dois", { p_caso_id: caso.id, p_nota: nota.trim() })
        : acao === "recolher" ? sb.rpc("garantia_concluir_recolhimento", { p_caso_id: caso.id, p_modo: opcao, p_nota: nota.trim() })
        : sb.rpc("garantia_concluir_indenizacao", { p_caso_id: caso.id, p_resultado: opcao, p_valor: opcao === "recebida" ? Number(valor.replace(",", ".")) : null, p_nota: nota.trim() });
      const { error } = await chamada;
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: [CHAVE] }); toast.success("Garantia atualizada."); onFechar(); },
    onError: (e) => toast.error(rawMessage(e)),
  });
  const titulo = { resposta: "Registrar resposta dos Correios", recebeu_dois: "Cliente recebeu os dois", recolher: "Concluir o recolhimento do duplicado", indenizacao: "Concluir a indenização" }[acao];
  const opcoes: [string, string][] | null =
    acao === "resposta" ? [["extravio", "Extravio"], ["entrega_confirmada", "Entrega confirmada"]]
    : acao === "recolher" ? [["retirada", "Retirada"], ["postagem_reversa", "Postagem reversa"]]
    : acao === "indenizacao" ? [["recebida", "Indenização recebida"], ["negada", "Negada"]] : null;
  const notaObrigatoria = acao !== "resposta";
  const invalido = (notaObrigatoria && nota.trim().length < 3) || (acao === "indenizacao" && opcao === "recebida" && !(Number(valor.replace(",", ".")) > 0));
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{caso.origem_id_externo} → {caso.reposicao_id_externo}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {opcoes && (
            <RadioGroup value={opcao} onValueChange={setOpcao} className="grid gap-2">
              {opcoes.map(([v, r]) => <label key={v} className="flex items-center gap-2 text-sm"><RadioGroupItem value={v} />{r}</label>)}
            </RadioGroup>
          )}
          {acao === "indenizacao" && opcao === "recebida" && (
            <div className="space-y-1.5"><Label htmlFor="gar-valor">Valor recebido (R$) *</Label><Input id="gar-valor" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="gar-nota">{notaObrigatoria ? "O que aconteceu *" : "Observação"}</Label>
            <Textarea id="gar-nota" rows={3} value={nota} onChange={(e) => setNota(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Voltar</Button>
          <Button disabled={invalido || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Salvando…" : "Confirmar"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CartaoCaso({ caso, pedidoId }: { caso: GarantiaCaso; pedidoId?: string }) {
  const [acao, setAcao] = useState<Acao | null>(null);
  const podeResposta = usePermissaoAcaoOuSuperAdmin("acao.garantia_registrar_resposta_correios").permitido;
  const podeDois = usePermissaoAcaoOuSuperAdmin("acao.garantia_cliente_recebeu_os_dois").permitido;
  const podeRecolher = usePermissaoAcaoOuSuperAdmin("acao.garantia_concluir_recolhimento").permitido;
  const podeIndenizar = usePermissaoAcaoOuSuperAdmin("acao.garantia_concluir_indenizacao").permitido;
  const ehOrigem = pedidoId === caso.pedido_origem_id;
  const outro = ehOrigem ? { id: caso.pedido_reposicao_id, ext: caso.reposicao_id_externo, papel: "Reposição" } : { id: caso.pedido_origem_id, ext: caso.origem_id_externo, papel: "Pedido original" };
  const vigiando = caso.status === "aberto" && caso.variacao === "nao_recebeu";
  return (
    <div className="space-y-1.5 rounded-md border bg-muted/40 p-2 text-sm">
      <p className="flex items-center gap-1.5 font-medium"><ShieldCheck className="h-4 w-4" aria-hidden="true" />Garantia · {VARIACAO[caso.variacao]}</p>
      <p>{outro.papel}: <Link className="font-medium underline-offset-2 hover:underline" to={`/pedidos/${outro.id}`}>{outro.ext ?? "pedido"}</Link>
        {caso.motivo_nome && <span className="text-muted-foreground"> · {caso.motivo_nome}</span>}</p>
      <p className="text-muted-foreground">
        {caso.desfecho ? `Desfecho: ${DESFECHO[caso.desfecho] ?? caso.desfecho}` : `Passo atual: ${caso.passo_atual ?? "—"}`}
        {caso.reposicao_entregue_em && ` · reposição entregue em ${formatDateBR(caso.reposicao_entregue_em)}`}
      </p>
      {caso.variacao === "nao_recebeu" && (
        <p className="text-muted-foreground">Protocolo: {caso.contestacao_protocolo ?? "—"} · Resposta dos Correios: {caso.contestacao_resposta === "extravio" ? "extravio" : caso.contestacao_resposta === "entrega_confirmada" ? "entrega confirmada" : "aguardando"}</p>
      )}
      {caso.indenizacao_resultado && <p className="text-muted-foreground">Indenização {caso.indenizacao_resultado === "negada" ? "negada" : `recebida ${formatBRL(caso.indenizacao_valor)}`}</p>}
      {caso.devolucao_id && <p>Devolução: <span className="font-medium">{caso.devolucao_numero}</span> (sem reembolso)</p>}
      {caso.status !== "encerrado" && (
        <div className="flex flex-wrap gap-2 pt-1">
          {vigiando && podeResposta && !caso.contestacao_resposta && <Button size="sm" variant="outline" onClick={() => setAcao("resposta")}>Registrar resposta dos Correios</Button>}
          {vigiando && podeDois && <Button size="sm" variant="outline" onClick={() => setAcao("recebeu_dois")}>Cliente recebeu os dois</Button>}
          {caso.status === "duplicado" && podeRecolher && <Button size="sm" variant="outline" onClick={() => setAcao("recolher")}>Concluir recolhimento</Button>}
          {caso.status === "indenizacao" && podeIndenizar && <Button size="sm" variant="outline" onClick={() => setAcao("indenizacao")}>Concluir indenização</Button>}
        </div>
      )}
      {acao && <AcaoGarantia caso={caso} acao={acao} onFechar={() => setAcao(null)} />}
    </div>
  );
}

/** Bloco "Garantia" nas gavetas do pedido de origem e da reposição. */
export function GarantiaPedido({ pedidoId }: { pedidoId: string | null | undefined }) {
  const q = useQuery({
    queryKey: [CHAVE, "pedido", pedidoId],
    enabled: !!pedidoId,
    queryFn: () => lerCasos(`pedido_origem_id.eq.${pedidoId},pedido_reposicao_id.eq.${pedidoId}`),
  });
  if (q.isError) return <p className="text-xs text-destructive">Garantia: {rawMessage(q.error)}</p>;
  if (!q.data?.length) return null;
  return <div className="space-y-2">{q.data.map((c) => <CartaoCaso key={c.id} caso={c} pedidoId={pedidoId ?? undefined} />)}</div>;
}

/** Na devolução: "Aberta pela garantia <caso>". */
export function GarantiaDaDevolucao({ devolucaoId }: { devolucaoId: string }) {
  const q = useQuery({ queryKey: [CHAVE, "devolucao", devolucaoId], queryFn: () => lerCasos(`devolucao_id.eq.${devolucaoId}`) });
  if (q.isError) return <p className="text-xs text-destructive">Garantia: {rawMessage(q.error)}</p>;
  const c = q.data?.[0];
  if (!c) return null;
  return (
    <p className="rounded-md border bg-muted/40 p-2 text-xs">
      Aberta pela garantia <Link className="font-medium underline-offset-2 hover:underline" to={`/pedidos/${c.pedido_origem_id}`}>{c.origem_id_externo} → {c.reposicao_id_externo}</Link> · sem reembolso
    </p>
  );
}
