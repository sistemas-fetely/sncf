/**
 * Cadastro/edição do contrato de consignado (3 modelos: venda_com_acerto,
 * consignacao_fiscal, venda_fora). Grava via RPC `fn_consignado_contrato_salvar`,
 * que também liga o centro ao parceiro e marca o parceiro em regime consignado.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BotaoGuardado } from "@/components/acesso/BotaoGuardado";
import { formatError } from "@/lib/format-error";
import { formatCNPJ } from "@/lib/cnpj";
import { hojeISO } from "@/lib/data";
import { cn } from "@/lib/utils";

type Parceiro = { id: string; razao_social: string; nome_fantasia: string | null; cnpj: string | null };

interface Props {
  aberto: boolean;
  onFechar: () => void;
  parceiroId?: string;
  onSalvo: () => void;
}

export function ContratoConsignadoDialog({ aberto, onFechar, parceiroId, onSalvo }: Props) {
  const sb = supabase as any;
  const [parceiro, setParceiro] = useState<Parceiro | null>(null);
  const [busca, setBusca] = useState("");
  const [modelo, setModelo] = useState("");
  const [centro, setCentro] = useState("");
  const [inicio, setInicio] = useState(hojeISO());
  const [meses, setMeses] = useState("12");
  const [renova, setRenova] = useState(true);
  const [pct, setPct] = useState("");
  const [dia, setDia] = useState("");
  const [exposicaoMaxima, setExposicaoMaxima] = useState("");
  const [obs, setObs] = useState("");
  // Ciclo e cobrança do acerto (todos os modelos)
  const [cicloTipo, setCicloTipo] = useState<"mensal" | "dias">("mensal");
  const [cicloDias, setCicloDias] = useState("");
  const [diaCorte, setDiaCorte] = useState("");
  const [diaAcerto, setDiaAcerto] = useState("");
  const [instrumento, setInstrumento] = useState<string>("");
  const [contaRecebimento, setContaRecebimento] = useState("");
  const [prazoBase, setPrazoBase] = useState<"nf" | "dia_acerto">("nf");
  const [prazoNf, setPrazoNf] = useState("");
  const [salvando, setSalvando] = useState(false);

  const modelosQ = useQuery({
    queryKey: ["consignado-modelo-dim"],
    enabled: aberto,
    queryFn: async () => {
      const { data, error } = await sb.from("consignado_modelo_dim").select("codigo, nome, descricao, ordem").eq("ativo", true).order("ordem");
      if (error) throw error;
      return (data ?? []) as { codigo: string; nome: string; descricao: string | null }[];
    },
  });

  const centrosQ = useQuery({
    queryKey: ["consignado-centros-parceiro"],
    enabled: aberto,
    queryFn: async () => {
      const { data, error } = await sb.from("centro_distribuicao").select("id, codigo, nome").eq("ativo", true).order("nome");
      if (error) throw error;
      return ((data ?? []) as { id: string; codigo: string; nome: string }[]).filter(c => c.codigo !== "XPM-SC" && c.codigo !== "SITE-SP");
    },
  });

  const contasQ = useQuery({
    queryKey: ["consignado-contas-recebimento"],
    enabled: aberto,
    queryFn: async () => {
      const { data, error } = await sb.from("contas_bancarias")
        .select("id, nome_exibicao, banco_codigo").eq("ativo", true).order("nome_exibicao");
      if (error) throw error;
      return (data ?? []) as { id: string; nome_exibicao: string; banco_codigo: string | null }[];
    },
  });

  const parceiroFixoQ = useQuery({
    queryKey: ["consignado-contrato-dialog", parceiroId],
    enabled: aberto && !!parceiroId,
    queryFn: async () => {
      const { data: p, error: e1 } = await sb.from("parceiros_comerciais").select("id, razao_social, nome_fantasia, cnpj").eq("id", parceiroId).maybeSingle();
      if (e1) throw e1;
      const { data: c, error: e2 } = await sb.from("consignado_contrato").select("*").eq("parceiro_id", parceiroId).eq("ativo", true).maybeSingle();
      if (e2) throw e2;
      let centroCodigo: string | null = null;
      if (c?.centro_id) {
        const { data: cd, error: e3 } = await sb.from("centro_distribuicao").select("codigo").eq("id", c.centro_id).maybeSingle();
        if (e3) throw e3;
        centroCodigo = cd?.codigo ?? null;
      }
      return { parceiro: p as Parceiro | null, contrato: c as any, centroCodigo };
    },
  });

  const buscaQ = useQuery({
    queryKey: ["consignado-busca-parceiro", busca],
    enabled: aberto && !parceiroId && busca.trim().length >= 2,
    queryFn: async () => {
      const t = busca.trim().replace(/[%,()]/g, " ");
      const dig = t.replace(/\D/g, "");
      const ors = [`razao_social.ilike.%${t}%`, `nome_fantasia.ilike.%${t}%`];
      if (dig.length >= 3) ors.push(`cnpj.ilike.%${dig}%`);
      const { data, error } = await sb.from("parceiros_comerciais").select("id, razao_social, nome_fantasia, cnpj").or(ors.join(",")).order("razao_social").limit(20);
      if (error) throw error;
      return (data ?? []) as Parceiro[];
    },
  });

  // reinicia ao abrir
  useEffect(() => {
    if (!aberto) return;
    setParceiro(null); setBusca(""); setModelo(""); setCentro(""); setInicio(hojeISO()); setMeses("12");
    setRenova(true); setPct(""); setDia(""); setExposicaoMaxima(""); setObs(""); setInstrumento(""); setContaRecebimento(""); setPrazoNf("");
    setCicloTipo("mensal"); setCicloDias(""); setDiaCorte(""); setDiaAcerto(""); setPrazoBase("nf"); setSalvando(false);
  }, [aberto]);

  // preenche com contrato ativo
  useEffect(() => {
    const d = parceiroFixoQ.data;
    if (!aberto || !d) return;
    setParceiro(d.parceiro);
    const c = d.contrato;
    if (c) {
      setModelo(c.modelo ?? "");
      setCentro(d.centroCodigo ?? "");
      setInicio(c.vigencia_inicio ?? hojeISO());
      setMeses(c.vigencia_meses != null ? String(c.vigencia_meses) : "");
      setRenova(c.renovacao_automatica ?? true);
      setPct(c.pct_retencao != null ? String(c.pct_retencao) : "");
      setDia(c.dia_repasse != null ? String(c.dia_repasse) : "");
      setExposicaoMaxima(c.exposicao_maxima != null ? String(c.exposicao_maxima) : "");
      setObs(c.observacao ?? "");
      setCicloTipo(c.ciclo_tipo === "dias" ? "dias" : "mensal");
      setCicloDias(c.ciclo_dias != null ? String(c.ciclo_dias) : "");
      setDiaCorte(c.dia_corte_relatorio != null ? String(c.dia_corte_relatorio) : "");
      setDiaAcerto(c.dia_acerto != null ? String(c.dia_acerto) : "");
      setInstrumento(c.instrumento ?? "");
      setContaRecebimento(c.conta_recebimento_id ?? "");
      setPrazoBase(c.prazo_base === "dia_acerto" ? "dia_acerto" : "nf");
      setPrazoNf(c.prazo_pagamento_dias != null ? String(c.prazo_pagamento_dias) : "");
    }
  }, [aberto, parceiroFixoQ.data]);

  async function salvar() {
    const nMeses = Number(meses);
    const vendaFora = modelo === "venda_fora";
    const nPct = !vendaFora || pct.trim() === "" ? null : Number(pct.replace(",", "."));
    const nDia = !vendaFora || dia.trim() === "" ? null : Number(dia);
    const int = (v: string) => (v.trim() === "" ? null : Number(v));
    const nCicloDias = cicloTipo === "dias" ? int(cicloDias) : null;
    const nDiaAcerto = cicloTipo === "mensal" ? int(diaAcerto) : null;
    const nDiaCorte = int(diaCorte);
    const nExposicaoMaxima = exposicaoMaxima.trim() === "" ? null : Number(exposicaoMaxima.replace(",", "."));
    if (!parceiro) return toast.error("Escolha o parceiro.");
    if (!modelo) return toast.error("Escolha o modelo.");
    if (!centro) return toast.error("Escolha o centro do parceiro.");
    if (!inicio) return toast.error("Informe o início da vigência.");
    if (!Number.isInteger(nMeses) || nMeses <= 0) return toast.error("Duração deve ser um número inteiro de meses maior que zero.");
    if (vendaFora && nPct == null) return toast.error("% retido pelo parceiro é obrigatório no modelo venda fora.");
    if (nPct != null && (isNaN(nPct) || nPct < 0 || nPct > 99.999)) return toast.error("% retido deve estar entre 0 e 99,999.");
    if (nDia != null && (!Number.isInteger(nDia) || nDia < 1 || nDia > 31)) return toast.error("Dia do repasse deve ser entre 1 e 31.");
    const dia131 = (n: number | null) => n != null && Number.isInteger(n) && n >= 1 && n <= 31;
    if (cicloTipo === "mensal" && !dia131(nDiaAcerto)) return toast.error("Dia do acerto é obrigatório (1 a 31) no ciclo mensal.");
    if (cicloTipo === "dias" && (nCicloDias == null || !Number.isInteger(nCicloDias) || nCicloDias <= 0)) return toast.error("Dias do ciclo é obrigatório (inteiro maior que zero).");
    if (nDiaCorte != null && !dia131(nDiaCorte)) return toast.error("Dia de corte do relatório deve ser entre 1 e 31.");
    const nPrazoNf = prazoBase === "nf" ? int(prazoNf) : null;
    if (nPrazoNf != null && (!Number.isInteger(nPrazoNf) || nPrazoNf <= 0)) return toast.error("Prazo após a NF deve ser um número inteiro de dias maior que zero.");
    if (nExposicaoMaxima != null && (!Number.isFinite(nExposicaoMaxima) || nExposicaoMaxima < 0)) return toast.error("Exposição máxima deve ser um valor válido maior ou igual a zero.");
    if (instrumento === "pix" && !contaRecebimento) return toast.error("Escolha a conta de recebimento para PIX.");
    setSalvando(true);
    try {
      const { data, error } = await sb.rpc("fn_consignado_contrato_salvar", {
        p_parceiro_id: parceiro.id,
        p_modelo: modelo,
        p_centro_codigo: centro,
        p_vigencia_inicio: inicio,
        p_vigencia_meses: nMeses,
        p_renovacao_automatica: renova,
        p_pct_retencao: nPct,
        p_dia_repasse: nDia,
        p_exposicao_maxima: nExposicaoMaxima,
        p_observacao: obs.trim() || null,
        p_ciclo_tipo: cicloTipo,
        p_ciclo_dias: nCicloDias,
        p_dia_corte_relatorio: nDiaCorte,
        p_dia_acerto: nDiaAcerto,
        p_prazo_pagamento_dias: nPrazoNf,
        p_prazo_base: prazoBase,
        p_instrumento: instrumento || null,
        p_conta_recebimento_id: instrumento === "pix" ? contaRecebimento || null : null,
      });
      if (error) throw error;
      if (data?.ok === false) throw new Error(data?.erro ?? "O banco recusou o contrato.");
      toast.success(`Contrato salvo: ${data?.parceiro ?? parceiro.razao_social} · ${data?.centro ?? centro}`);
      onSalvo();
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setSalvando(false);
    }
  }

  const modeloSel = modelosQ.data?.find(m => m.codigo === modelo);
  const erroCarga = modelosQ.error || centrosQ.error || parceiroFixoQ.error || contasQ.error;
  const contaSel = contasQ.data?.find(c => c.id === contaRecebimento);

  return (
    <Dialog open={aberto} onOpenChange={o => { if (!o) onFechar(); }}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{parceiroId ? "Contrato de consignado" : "Novo contrato de consignado"}</DialogTitle>
          <DialogDescription>Modelo, centro do parceiro, vigência e retenção.</DialogDescription>
        </DialogHeader>
        {erroCarga && <p className="text-sm text-destructive">Falha ao carregar: {formatError(erroCarga)}</p>}
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>Parceiro *</Label>
            {parceiro ? (
              <div className="flex items-center justify-between rounded border p-2 text-sm">
                <div><div className="font-medium">{parceiro.razao_social}</div><div className="text-xs text-muted-foreground">{parceiro.cnpj ? formatCNPJ(parceiro.cnpj) : "sem CNPJ"}</div></div>
                {!parceiroId && <Button variant="ghost" size="sm" onClick={() => setParceiro(null)}>Trocar</Button>}
              </div>
            ) : parceiroId ? (
              <p className="text-sm text-muted-foreground">{parceiroFixoQ.isLoading ? "Carregando…" : "Parceiro não encontrado."}</p>
            ) : (
              <>
                <Input placeholder="Razão social, nome fantasia ou CNPJ" value={busca} onChange={e => setBusca(e.target.value)} />
                {buscaQ.error && <p className="text-xs text-destructive">{formatError(buscaQ.error)}</p>}
                {busca.trim().length >= 2 && (
                  <div className="max-h-48 overflow-y-auto rounded border">
                    {buscaQ.isLoading ? <p className="p-2 text-xs text-muted-foreground">Buscando…</p> :
                      (buscaQ.data ?? []).length === 0 ? <p className="p-2 text-xs text-muted-foreground">Nenhum parceiro encontrado.</p> :
                      buscaQ.data!.map(p => (
                        <button key={p.id} type="button" onClick={() => setParceiro(p)} className="block w-full px-2 py-1.5 text-left text-sm hover:bg-muted">
                          <div>{p.razao_social}</div><div className="text-xs text-muted-foreground">{p.cnpj ? formatCNPJ(p.cnpj) : "sem CNPJ"}</div>
                        </button>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="space-y-1">
            <Label>Modelo *</Label>
            <Select value={modelo} onValueChange={setModelo}>
              <SelectTrigger><SelectValue placeholder="Escolha o modelo" /></SelectTrigger>
              <SelectContent>{(modelosQ.data ?? []).map(m => <SelectItem key={m.codigo} value={m.codigo}>{m.nome}</SelectItem>)}</SelectContent>
            </Select>
            {modeloSel?.descricao && <p className="text-xs text-muted-foreground">{modeloSel.descricao}</p>}
          </div>

          <div className="space-y-1">
            <Label>Centro do parceiro *</Label>
            <Select value={centro} onValueChange={setCentro}>
              <SelectTrigger><SelectValue placeholder="Escolha o centro" /></SelectTrigger>
              <SelectContent>{(centrosQ.data ?? []).map(c => <SelectItem key={c.codigo} value={c.codigo}>{c.nome}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Início da vigência *</Label><Input type="date" value={inicio} onChange={e => setInicio(e.target.value)} /></div>
            <div className="space-y-1"><Label>Duração (meses) *</Label><Input type="number" min={1} step={1} value={meses} onChange={e => setMeses(e.target.value)} /></div>
          </div>

          <div className="flex items-center gap-2"><Switch checked={renova} onCheckedChange={setRenova} id="renova" /><Label htmlFor="renova">Renovação automática</Label></div>

          {modelo === "venda_fora" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>% retido pelo parceiro sobre a venda *</Label>
                <Input inputMode="decimal" value={pct} onChange={e => setPct(e.target.value)} placeholder="0" />
                <p className="text-xs text-muted-foreground">Tudo o que o parceiro retém na venda: aluguel, comissões e sistema</p>
              </div>
              <div className="space-y-1"><Label>Dia do repasse</Label><Input type="number" min={1} max={31} value={dia} onChange={e => setDia(e.target.value)} /></div>
            </div>
          )}

          <div className="space-y-3 rounded border p-3">
            <div className="text-sm font-medium">Ciclo do acerto</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Ciclo</Label>
                <Select value={cicloTipo} onValueChange={v => setCicloTipo(v as "mensal" | "dias")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mensal">Mensal</SelectItem>
                    <SelectItem value="dias">A cada N dias</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {cicloTipo === "mensal" ? (
                <div className="space-y-1"><Label>Dia do acerto *</Label><Input type="number" min={1} max={31} step={1} value={diaAcerto} onChange={e => setDiaAcerto(e.target.value)} /></div>
              ) : (
                <div className="space-y-1"><Label>Dias do ciclo *</Label><Input type="number" min={1} step={1} value={cicloDias} onChange={e => setCicloDias(e.target.value)} /></div>
              )}
            </div>
            <div className="space-y-1">
              <Label>Dia de corte do relatório do parceiro</Label>
              <Input type="number" min={1} max={31} step={1} value={diaCorte} onChange={e => setDiaCorte(e.target.value)} />
              <p className="text-xs text-muted-foreground">Quando o parceiro fecha e envia o relatório de vendas</p>
            </div>
          </div>

          <div className="space-y-3 rounded border p-3">
            <div className="text-sm font-medium">Cobrança do acerto</div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Instrumento</Label>
                <Select value={instrumento || "padrao"} onValueChange={v => setInstrumento(v === "padrao" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="padrao">Padrão (boleto)</SelectItem>
                    <SelectItem value="pix">PIX</SelectItem>
                    <SelectItem value="boleto">Boleto</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Base do prazo</Label>
                <Select value={prazoBase} onValueChange={v => setPrazoBase(v as "nf" | "dia_acerto")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="nf">Após emissão da NF de venda</SelectItem>
                    <SelectItem value="dia_acerto">No dia do acerto</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {["pix", "transferencia", "deposito"].includes(instrumento) && (
              <div className="space-y-1">
                <Label htmlFor="conta-recebimento">Conta de recebimento{instrumento === "pix" ? " *" : ""}</Label>
                <Select value={contaRecebimento || "escolher"} onValueChange={v => setContaRecebimento(v === "escolher" ? "" : v)} disabled={contasQ.isLoading}>
                  <SelectTrigger id="conta-recebimento"><SelectValue placeholder="— escolher —" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="escolher">— escolher —</SelectItem>
                    {(contasQ.data ?? []).map(c => <SelectItem key={c.id} value={c.id}>{c.nome_exibicao}</SelectItem>)}
                  </SelectContent>
                </Select>
                {contaSel && <p className="text-xs text-muted-foreground">{contaSel.banco_codigo === "422"
                  ? "Gera link PIX Safra na confirmação do acerto"
                  : "PIX na chave da conta; sem link — concilia pelo extrato"}</p>}
              </div>
            )}
            {prazoBase === "nf" && (
              <div className="space-y-1">
                <Label>Prazo (dias)</Label>
                <Input type="number" min={1} step={1} value={prazoNf} onChange={e => setPrazoNf(e.target.value)} />
                <p className="text-xs text-muted-foreground">Vencimento = emissão da NF de venda + estes dias</p>
              </div>
            )}
          </div>

          <div className={cn("space-y-1 rounded border p-3", modelo === "venda_fora" && "border-warning/60 bg-warning/5")}>
            <Label htmlFor="exposicao-maxima">Exposição máxima na loja (R$, a custo){modelo === "venda_fora" ? " *" : ""}</Label>
            <Input
              id="exposicao-maxima"
              inputMode="decimal"
              value={exposicaoMaxima}
              onChange={e => setExposicaoMaxima(e.target.value)}
              placeholder="Sem limite"
            />
            <p className="text-xs text-muted-foreground">Valor máximo de mercadoria nossa no parceiro. A remessa avisa quando passar.</p>
          </div>

          <div className="space-y-1"><Label>Observação</Label><Textarea value={obs} onChange={e => setObs(e.target.value)} rows={2} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar} disabled={salvando}>Cancelar</Button>
          <BotaoGuardado slug="acao.consignado_contrato_gerir" rotuloAcao="Salvar contrato de consignado" onClick={salvar} disabled={salvando} className={cn()}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar contrato
          </BotaoGuardado>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ContratoConsignadoDialog;
