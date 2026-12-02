// REENVIO-B2C (01/12/2026): gaveta da devolução — endereço e NF de reenvio, troca de desfecho/motivo por admin.
// Etapa e rótulos vêm de vw_devolucao_reenvio + devolucao_reenvio_etapa; o banco recusa estados inválidos.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatError } from "@/lib/format-error";
import { fetchCep } from "@/lib/viacep";
import { chamarEdge } from "@/lib/pedidos/edgePagamento";
import { DESFECHO_ROTULO } from "@/lib/devolucao/naoEntregue";
import { ReenvioCd } from "./ReenvioCd";
import { ENDERECO_VAZIO, podeEditarEnderecoReenvio, podeForcarReenvio, podeGerarNfReenvio, validarEnderecoReenvio, type EnderecoReenvio } from "@/lib/devolucao/reenvio";

const sb = supabase as any;

export type ReenvioLinha = {
  id: string; numero: string; pedido_ref: string | null; endereco_reenvio: Partial<EnderecoReenvio> | null;
  nf_sub_status: string | null; nf_sub_numero: string | null; nf_sub_erro: string | null;
  reenvio_status: string | null; reenvio_erro: string | null; reenvio_forcado_em: string | null; reenvio_xpm_anterior: string | null; shopify_rastreio_aviso?: string | null;
  xpm_expedicao_codigo: string | null; qtd_declarada: number | null; qtd_retornada: number | null;
  etapa: string | null; etapa_rotulo: string | null; etapa_descricao: string | null; etapa_tom: "pendente" | "erro" | "ok" | null;
};

export const QK_REENVIO = ["vw_devolucao_reenvio"] as const;

async function rpc(nome: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(nome, args);
  if (error) throw error;
  if (data && typeof data === "object" && (data as any).ok === false) throw new Error((data as any).erro ?? "O banco recusou a operação.");
  return data;
}

export function useReenvios() {
  return useQuery({
    queryKey: QK_REENVIO,
    queryFn: async () => {
      const { data, error } = await sb.from("vw_devolucao_reenvio").select("*");
      if (error) throw error;
      return new Map(((data ?? []) as ReenvioLinha[]).map((r) => [r.id, r]));
    },
  });
}

export function useEhAdminDevolucao() {
  return useQuery({
    queryKey: ["fn_eh_admin_devolucao"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await sb.rpc("fn_eh_admin_devolucao");
      if (error) throw error;
      return data === true;
    },
  });
}

const TOM: Record<string, string> = {
  pendente: "bg-warning/10 text-warning border-warning/20",
  erro: "bg-destructive/10 text-destructive border-destructive/20",
  ok: "bg-success/10 text-success border-success/20",
};

export function SeloReenvio({ r }: { r: ReenvioLinha | undefined }) {
  if (!r?.etapa_rotulo) return null;
  return <Badge variant="outline" title={r.etapa_descricao ?? undefined} className={cn("font-normal whitespace-nowrap", TOM[r.etapa_tom ?? "pendente"])}>{r.etapa_rotulo}</Badge>;
}

export function ReenvioPainel({ r, onMudou }: { r: ReenvioLinha; onMudou: () => Promise<void> | void }) {
  const qc = useQueryClient();
  const admin = useEhAdminDevolucao().data === true;
  const [end, setEnd] = useState<EnderecoReenvio>(ENDERECO_VAZIO);
  const [editando, setEditando] = useState(false);
  const [rodando, setRodando] = useState<string | null>(null);
  const [forcar, setForcar] = useState(false);
  const [motivoForcar, setMotivoForcar] = useState("");
  const [centroReenvio, setCentroReenvio] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [avisoCep, setAvisoCep] = useState("");
  const numeroRef = useRef<HTMLInputElement>(null);
  const consultaCep = useRef(0);
  const cepAtual = useRef("");
  const cepEmBusca = useRef("");
  const cepPreenchido = useRef("");
  useEffect(() => {
    const endereco = { ...ENDERECO_VAZIO, ...(r.endereco_reenvio ?? {}) } as EnderecoReenvio;
    const digitos = endereco.cep.replace(/\D/g, "").slice(0, 8);
    endereco.cep = digitos.replace(/^(\d{5})(\d)/, "$1-$2");
    setEnd(endereco); setEditando(!r.endereco_reenvio);
    cepAtual.current = digitos; cepEmBusca.current = ""; cepPreenchido.current = "";
    consultaCep.current += 1; setBuscandoCep(false); setAvisoCep("");
    return () => { consultaCep.current += 1; };
  }, [r.id, r.endereco_reenvio]);

  const buscarCep = async (valor: string) => {
    const cep = valor.replace(/\D/g, "");
    if (cep.length !== 8 || cepEmBusca.current === cep || cepPreenchido.current === cep) return;
    const consulta = ++consultaCep.current;
    cepEmBusca.current = cep; setBuscandoCep(true); setAvisoCep("");
    try {
      const resultado = await fetchCep(cep);
      if (consulta !== consultaCep.current || cepAtual.current !== cep) return;
      if (!resultado) { setAvisoCep("CEP não encontrado ou busca indisponível. Digite o endereço à mão."); return; }
      setEnd(anterior => ({ ...anterior, logradouro: resultado.logradouro ?? "", bairro: resultado.bairro ?? "", cidade: resultado.localidade ?? "", uf: resultado.uf ?? "" }));
      cepPreenchido.current = cep;
      numeroRef.current?.focus();
    } catch {
      if (consulta === consultaCep.current) setAvisoCep("Busca de CEP indisponível. Digite o endereço à mão.");
    } finally {
      if (consulta === consultaCep.current) { cepEmBusca.current = ""; setBuscandoCep(false); }
    }
  };
  const alterarCep = (valor: string) => {
    const digitos = valor.replace(/\D/g, "").slice(0, 8);
    if (digitos !== cepAtual.current) {
      consultaCep.current += 1; cepEmBusca.current = ""; cepPreenchido.current = "";
      setBuscandoCep(false); setAvisoCep("");
    }
    cepAtual.current = digitos;
    setEnd(anterior => ({ ...anterior, cep: digitos.replace(/^(\d{5})(\d)/, "$1-$2") }));
    if (digitos.length === 8) void buscarCep(digitos);
  };

  const atualizar = async () => { await qc.invalidateQueries(); await onMudou(); };
  const executar = async (chave: string, fn: () => Promise<unknown>, ok: string) => {
    setRodando(chave);
    try { await fn(); toast.success(ok); await atualizar(); return true; }
    catch (e) { toast.error(formatError(e)); return false; }
    finally { setRodando(null); }
  };
  const editavel = podeEditarEnderecoReenvio(r.nf_sub_status);
  const erroEnd = validarEnderecoReenvio(end);
  const campo = (k: keyof EnderecoReenvio, rotulo: string, cls = "") => (
    <div className={cn("space-y-1", cls)}>
      <Label className="text-xs" htmlFor={`reenvio-${k}`}>{rotulo}</Label>
      <Input id={`reenvio-${k}`} ref={k === "numero" ? numeroRef : undefined} className="h-8" value={end[k]} disabled={!editando} onChange={(e) => setEnd(anterior => ({ ...anterior, [k]: e.target.value }))} />
    </div>
  );

  return (
    <div className="min-w-0 space-y-2 border-t pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-xs font-medium text-muted-foreground">Reenvio</div>
        <SeloReenvio r={r} />
      </div>
      {r.etapa_descricao && <div className="text-xs text-muted-foreground">{r.etapa_descricao}</div>}
      <div className="text-xs text-muted-foreground">Retorno conferido: {r.qtd_retornada ?? 0} de {r.qtd_declarada ?? 0}{r.reenvio_forcado_em ? " · liberado por admin" : ""}</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <div className="col-span-2 space-y-1 sm:col-span-6">
          <Label className="text-xs" htmlFor="reenvio-cep">CEP</Label>
          <Input id="reenvio-cep" className="h-8 sm:max-w-40" value={end.cep} disabled={!editando} inputMode="numeric" placeholder="00000-000" maxLength={9}
            onChange={(e) => alterarCep(e.target.value)} onBlur={() => { if (editando) void buscarCep(end.cep); }} />
          <div aria-live="polite" className="text-xs text-muted-foreground">{buscandoCep ? "buscando…" : avisoCep}</div>
        </div>
        {campo("logradouro", "Logradouro", "col-span-2 sm:col-span-4")}
        {campo("numero", "Número", "sm:col-span-1")}
        {campo("complemento", "Complemento", "sm:col-span-1")}
        {campo("bairro", "Bairro", "col-span-2 sm:col-span-2")}
        {campo("cidade", "Cidade", "sm:col-span-2")}
        {campo("uf", "UF", "sm:col-span-1")}
      </div>
      <ReenvioCd id={r.id} ocupado={rodando !== null} onCentro={setCentroReenvio} executar={executar} />
      <div className="flex flex-wrap items-center gap-1.5">
        {editavel && !editando && <Button size="sm" variant="outline" onClick={() => setEditando(true)}>Editar endereço</Button>}
        {editavel && editando && (
          <Button size="sm" disabled={!!erroEnd || rodando !== null || buscandoCep}
            onClick={() => void executar("end", () => rpc("fn_devolucao_reenvio_salvar_endereco", { p_devolucao_id: r.id, p_endereco: end }), "Endereço de reenvio salvo (pedido atualizado).").then((ok) => ok && setEditando(false))}>
            {rodando === "end" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Salvar endereço
          </Button>
        )}
        {editando && erroEnd && <span className="text-xs text-muted-foreground">{erroEnd}</span>}
        {podeGerarNfReenvio(r.etapa) && (
          <Button size="sm" disabled={rodando !== null || !centroReenvio}
            onClick={() => void executar("nf", async () => {
              await rpc("fn_devolucao_reenvio_escolher_cd", { p_devolucao_id: r.id, p_centro: centroReenvio });
              return chamarEdge("refaturar-gerar-nf-substituta", { devolucao_id: r.id });
            }, "NF de reenvio criada em rascunho no Bling.")}>
            {rodando === "nf" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Gerar NF de reenvio
          </Button>
        )}
        {podeForcarReenvio(r.etapa, admin) && <Button size="sm" variant="outline" onClick={() => setForcar(true)}>Forçar NF sem conferência</Button>}
      </div>
      {r.nf_sub_numero && <div className="text-xs">NF de reenvio nº {r.nf_sub_numero} · {r.nf_sub_status}</div>}
      {r.nf_sub_erro && <div className="text-xs text-destructive">{r.nf_sub_erro}</div>}
      {r.reenvio_erro && <div className="text-xs text-destructive">{r.reenvio_erro}</div>}
      {r.shopify_rastreio_aviso && <div className="text-xs text-warning">{r.shopify_rastreio_aviso}</div>}
      {(r.xpm_expedicao_codigo || r.reenvio_xpm_anterior) && (
        <div className="text-xs text-muted-foreground">Expedição XPM: {r.xpm_expedicao_codigo ?? "—"}{r.reenvio_xpm_anterior ? ` (anterior ${r.reenvio_xpm_anterior})` : ""}</div>
      )}
      <Dialog open={forcar} onOpenChange={(o) => { if (!o) setForcar(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forçar NF de reenvio</DialogTitle>
            <DialogDescription>Libera a NF antes de o retorno físico estar todo conferido. Fica registrado na devolução e no pedido.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="reenvio-forcar-motivo">Motivo (mínimo 10 caracteres)</Label>
            <Textarea id="reenvio-forcar-motivo" value={motivoForcar} onChange={(e) => setMotivoForcar(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForcar(false)}>Voltar</Button>
            <Button disabled={motivoForcar.trim().length < 10 || rodando !== null}
              onClick={() => void executar("forcar", () => rpc("fn_devolucao_reenvio_forcar", { p_devolucao_id: r.id, p_motivo: motivoForcar.trim() }), "NF de reenvio liberada.").then((ok) => { if (ok) { setForcar(false); setMotivoForcar(""); } })}>
              Forçar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const DESFECHOS_TROCA = ["reembolso", "reenvio", "haver", "troca", "sem_ressarcimento", "nenhum"];

type MotivoParam = { valor: string; label: string; pai_valor: string | null };

/** Ações de admin na gaveta: trocar desfecho e trocar motivo. Só aparecem para admin (checado no banco). */
export function AcoesAdminDevolucao({ devolucao, onMudou }: {
  devolucao: { id: string; numero: string | null; canal: string | null; desfecho: string | null; motivo_codigo: string | null; encerrada: boolean };
  onMudou: () => Promise<void> | void;
}) {
  const qc = useQueryClient();
  const adminQ = useEhAdminDevolucao();
  const [aberto, setAberto] = useState<"desfecho" | "motivo" | null>(null);
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [rodando, setRodando] = useState(false);
  const motivosQ = useQuery({
    queryKey: ["parametros", "devolucao_motivo"],
    enabled: aberto === "motivo",
    queryFn: async () => {
      const { data, error } = await sb.from("parametros").select("valor,label,pai_valor").eq("categoria", "devolucao_motivo").eq("ativo", true).order("label");
      if (error) throw error;
      return (data ?? []) as MotivoParam[];
    },
  });
  if (adminQ.data !== true) return null;
  const opcoesDesfecho = DESFECHOS_TROCA.filter((c) => c !== devolucao.desfecho && (c !== "reenvio" || devolucao.canal === "b2c"));
  const abrir = (q: "desfecho" | "motivo") => { setAberto(q); setValor(""); setMotivo(""); };
  const confirmar = async () => {
    setRodando(true);
    try {
      if (aberto === "desfecho") await rpc("trocar_desfecho_devolucao", { p_devolucao_id: devolucao.id, p_desfecho_novo: valor, p_motivo: motivo.trim() });
      else await rpc("trocar_motivo_devolucao", { p_devolucao_id: devolucao.id, p_motivo_codigo: valor, p_justificativa: motivo.trim() });
      toast.success(aberto === "desfecho" ? "Desfecho trocado." : "Motivo trocado.");
      setAberto(null);
      await qc.invalidateQueries();
      await onMudou();
    } catch (e) { toast.error(formatError(e)); }
    finally { setRodando(false); }
  };
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {!devolucao.encerrada && devolucao.desfecho && devolucao.desfecho !== "nenhum" && (
        <Button size="sm" variant="outline" onClick={() => abrir("desfecho")}>Trocar desfecho</Button>
      )}
      <Button size="sm" variant="outline" onClick={() => abrir("motivo")}>Trocar motivo</Button>
      <Dialog open={aberto !== null} onOpenChange={(o) => { if (!o) setAberto(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{aberto === "desfecho" ? "Trocar desfecho" : "Trocar motivo"} · {devolucao.numero}</DialogTitle>
            <DialogDescription>
              {aberto === "desfecho"
                ? `Desfecho atual: ${DESFECHO_ROTULO[devolucao.desfecho ?? ""] ?? devolucao.desfecho}. A troca fica registrada na devolução e no pedido.`
                : "A troca fica registrada na devolução e no pedido."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>{aberto === "desfecho" ? "Novo desfecho" : "Novo motivo"}</Label>
              <Select value={valor} onValueChange={setValor}>
                <SelectTrigger aria-label={aberto === "desfecho" ? "Novo desfecho" : "Novo motivo"}><SelectValue placeholder="Escolha" /></SelectTrigger>
                <SelectContent>
                  {aberto === "desfecho"
                    ? opcoesDesfecho.map((c) => <SelectItem key={c} value={c}>{DESFECHO_ROTULO[c] ?? c}</SelectItem>)
                    : (motivosQ.data ?? []).filter((m) => m.valor !== devolucao.motivo_codigo).map((m) => <SelectItem key={m.valor} value={m.valor}>{m.label}{m.pai_valor ? ` · ${m.pai_valor}` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
              {aberto === "motivo" && motivosQ.isError && <div className="text-xs text-destructive">{formatError(motivosQ.error)}</div>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="admin-dev-motivo">Motivo da troca (obrigatório)</Label>
              <Textarea id="admin-dev-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(null)}>Voltar</Button>
            <Button disabled={!valor || motivo.trim().length < 5 || rodando} onClick={() => void confirmar()}>
              {rodando && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
