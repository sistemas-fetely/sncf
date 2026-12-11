import { useEstadoTela, useFocoAoVoltar } from "@/lib/navegacao";
/**
 * FUNIL DE DEVOLUÇÕES (30/09/2026): uma linha por devolução, lida da view
 * canônica `vw_devolucao_funil`. As 7 etapas (e1–e7) têm rótulo e descrição
 * na dimensão `devolucao_etapa`. A conferência física é uma etapa do funil
 * (ConferirRetornoDialog, inalterado).
 */
import { GarantiaDaDevolucao } from "@/components/pedidos/GarantiaPedido";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { CasaPageHeader } from "@/components/casa/CasaPageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Link } from "react-router-dom";
import { agruparAbertasPorCaso, fmtPrazoCurto, useProcessoTarefas } from "@/hooks/processos/useProcessoTarefas";
import { SeloProcessoTarefa } from "@/components/processos/SeloProcessoTarefa";
import { AndamentoCaso } from "@/components/processos/AndamentoCaso";
import { GarantiasAba, useGarantiaCasos } from "@/components/devolucao/GarantiasAba";
import { IconeGarantia } from "@/components/devolucao/IconeGarantia";
import { garantiaAberta } from "@/lib/devolucao/garantiasAba";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FilterInput } from "@/components/ui/filter-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAbaUrl } from "@/hooks/useAbaUrl";
import { AbaPermitida, ConteudoAba, usePodeVerAba } from "@/components/AbaGate";
import NfRetornoTab from "@/components/devolucoes/NfRetornoTab";
import { useContagemNfRetorno } from "@/components/devolucoes/useContagemNfRetorno";
import ReembolsosLojaTab from "@/components/devolucoes/ReembolsosLojaTab";
import { useReembolsosLoja } from "@/components/devolucoes/useReembolsosLoja";
import { abaNfRetornoPermitida } from "@/lib/devolucao/nfRetornoNavegacao";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChevronDown, ChevronRight, Copy, ExternalLink, Loader2, PackageCheck, RefreshCw, Search, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CodProduto } from "@/components/produto/CodProduto";
import { formatBRL } from "@/lib/format-currency";
import { formatError } from "@/lib/format-error";
import { fmtDataHora } from "@/lib/data";
import { LINHA_CABECALHO_COLADO } from "@/components/tabela/CabecalhoOrdenavel";
import { RodapePaginacao, lerTamanhoPaginaSalvo, type PageSizeOption } from "@/components/tabela/RodapePaginacao";
import { InfoMetrica } from "@/components/metricas/InfoMetrica";
import { useDevolucoesRetornoPendente } from "@/hooks/estoque/useDevolucoesRetornoPendente";
import { useItensDevolucao } from "@/hooks/estoque/useItensDevolucao";
import { ConferirRetornoDialog } from "@/components/estoque/ConferirRetornoDialog";
import { CancelamentoReembolsoPainel } from "@/components/devolucao/CancelamentoReembolsoPainel";
import { RessarcimentoExtrato } from "@/components/devolucao/RessarcimentoExtrato";
import { mostrarRessarcimentoExtrato } from "@/lib/devolucao/ressarcimentoExtrato";
import { DeclararCancelamentoDialog } from "@/components/devolucao/DeclararCancelamentoDialog";
import { BlocoFiscalDevolucao } from "@/components/devolucao/FiscalDevolucao";
import { EnviarNfXpm } from "@/components/devolucao/EnviarNfXpm";
import { EmitenteNfRetorno } from "@/components/devolucao/EmitenteNfRetorno";
import { CancelarDevolucao } from "@/components/devolucao/CancelarDevolucao";
import { estadoPostagem, etapaAtual, statusEtiqueta } from "@/lib/devolucao/prazoPostagem";
import { chamarRascunhoNfDevolucao } from "@/components/devolucao/NfDevolucaoBloco";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { ItensGavetaDevolucao } from "@/components/devolucao/ItensGavetaDevolucao";
import { rotuloFinanceiroDevolucao } from "@/lib/devolucao/gavetaDevolucao";
import { DESFECHO_ROTULO } from "@/lib/devolucao/naoEntregue";
import { podeSemRessarcimento } from "@/lib/devolucao/desfechoCancelamento";
import { DeclararExtravio, NfPerdaCard, useExtravio } from "@/components/devolucao/ExtravioDevolucao";
import { NaoEntregueControle, TitulosPedidoDevolucao, useEstadoNaoEntregue } from "@/components/devolucao/NaoEntregueDevolucao";
import { linhaTrsRetorno, type TrsRetorno } from "@/lib/devolucao/trsRetorno";
import { CorrecoesNfLista, contarCorrecoesAbertas, useCorrecoesNf } from "@/components/devolucao/CorrecoesNfLista";
import { DEVOLUCAO_ATIVA, useDevolucoesVD } from "@/components/venda-direta/DevolucaoVendaDireta";
import { AcoesAdminDevolucao, ReenvioPainel, SeloReenvio, useReenvios } from "@/components/devolucao/ReenvioDevolucao";
import { LiberarCreditoDevolucao } from "@/components/devolucao/LiberarCreditoDevolucao";
import { BannerDivergenciaLoja, EditarDeclaracaoDialog, IconeDivergenciaLoja, podeEditarDeclaracao, type ItemDeclaracao } from "@/components/devolucao/EditarDeclaracaoDialog";

type Funil = {
  id: string; numero: string | null; canal: string | null; status: string | null; status_efetivo: string | null;
  fiscal_acao: string | null;
  pedido_ref: string | null; cliente: string | null; motivo_rotulo: string | null; motivo_exibicao: string | null; culpa: string | null;
  dias_desde: number | null; valor_credito: number | null; skus: number | null;
  qtd_declarada: number | null; qtd_retornada: number | null; qtd_pendente: number | null;
  destino_codigo: string | null; reversa_origem: string | null; rastreio_efetivo: string | null; rastreio_status: string | null;
  frete_reverso_por_conta: string | null;
  exige_transferencia_cd: boolean | null;
  sem_retorno_fisico: boolean | null;
  destino_retorno: string | null;
  pendencias_encerramento: string[] | null;
  transferencia_pedido_id: string | null; transferencia_numero: string | null; transferencia_ok: boolean | null;
  e1_aberta: boolean; e2_reversa: boolean; e3_recebida: boolean; e4_conferida: boolean;
  e5_nf_resolvida: boolean; e6_ressarcida: boolean; e7_encerrada: boolean;
  ressarcimento_mov_id: string | null;
  nf_vinculo_confirmado: boolean | null; nf_retorno_sugerida: string | null;
  nf_vinculo_sugerido_id: string | null; grau_sugerido?: string | null;
  motivo_codigo?: string | null;
  desfecho: string | null; e_decisao_comercial: boolean | null; e_estoque_ajustado: boolean | null;
  haver_id: string | null;
  refund_ok: boolean | null; refund_valor: number | null;
  recebido_em: string | null; criado_em: string | null; encerrado_em: string | null;
};
type Etapa = { codigo: string; rotulo: string; ordem: number; natureza: string | null; descricao: string | null; obrigatoria_encerramento: boolean; campo_funil: string | null; nao_aplica_sem_retorno: boolean | null };

const QK_FUNIL = ["vw_devolucao_funil"];

const DESFECHO_BOTOES: { codigo: string; rotulo: string; soB2b?: boolean }[] = [
  { codigo: "reenvio", rotulo: "Reenviar" }, { codigo: "reembolso", rotulo: "Reembolsar" }, { codigo: "haver", rotulo: "Gerar haver" }, { codigo: "troca", rotulo: "Troca" },
  { codigo: "abater_divida", rotulo: "Abater dívida", soB2b: true },
];
const ALTURA_CASA_HEADER = 64;
const CHAVE_PAGINA_DEVOLUCAO = "fetely:estoque:retorno-devolucao:page-size";
const sb = supabase as any;

function formatNum(v: number | null | undefined) {
  return new Intl.NumberFormat("pt-BR").format(Number(v ?? 0));
}
/** dd/mm/aa em Brasília (timestamptz). */
function fmtDataCurta(v: string | null | undefined, vazio = "—") {
  if (!v) return vazio;
  const d = new Date(v);
  if (isNaN(d.getTime())) return vazio;
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit" });
}
/** dd/mm em Brasília (timestamptz). */
function fmtDiaMes(v: string | null | undefined, vazio = "—") {
  if (!v) return vazio;
  const d = new Date(v);
  if (isNaN(d.getTime())) return vazio;
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
}
const statusDe = (d: Funil) => String(d.status_efetivo ?? d.status ?? "");

async function rpc(nome: string, args: Record<string, unknown>) {
  const { data, error } = await sb.rpc(nome, args);
  if (error) throw error;
  if (data && typeof data === "object" && (data as any).ok === false) throw new Error((data as any).erro ?? "O banco recusou a operação.");
  return data;
}

function FunilSteps({ d, etapas }: { d: Funil; etapas: Etapa[] }) {
  return (
    <div className="flex items-center gap-1">
      {etapas.map((e, idx) => {
        // DIMENSÃO VIA TABELA: a coluna do funil que marca a etapa vem de devolucao_etapa.campo_funil.
        const feito = e.campo_funil ? Boolean((d as Record<string, unknown>)[e.campo_funil]) : false;
        const sugerida = e.codigo === "nf_resolvida" && !feito && !!d.nf_retorno_sugerida;
        const naoAplica = !!d.sem_retorno_fisico && !!e.nao_aplica_sem_retorno;
        return (
          <Tooltip key={e.codigo}>
            <TooltipTrigger asChild>
              <span className={cn("h-3 w-3 rounded-full border",
                naoAplica ? "border-dashed bg-background border-muted-foreground/40" : feito ? "bg-primary border-primary" : sugerida ? "bg-warning border-warning" : "bg-muted border-border")} />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <div className="font-medium">{idx + 1}. {e.rotulo}</div>
              {naoAplica && <div className="text-xs">Não se aplica — sem retorno físico (o produto não saiu do Site SP).</div>}
              {!naoAplica && e.descricao && <div className="text-xs">{e.descricao}</div>}
              {sugerida && <div className="text-xs mt-1">NF de retorno {d.nf_retorno_sugerida} capturada — confirme o vínculo na área fiscal de Devoluções e Correções</div>}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Datas do funil exibidas sob a etapa (só as que o funil tem). */
const DATA_ETAPA: Record<string, keyof Funil> = { aberta: "criado_em", recebida: "recebido_em", encerrada: "encerrado_em" };

/** Stepper com nomes para a gaveta (a tabela segue com FunilSteps compacto). */
function FunilStepper({ d, etapas, prazoPostagem, extravio = false }: { d: Funil; etapas: Etapa[]; prazoPostagem: number | null; extravio?: boolean }) {
  const passos = etapas.map((e) => {
    const feito = e.campo_funil ? Boolean((d as Record<string, unknown>)[e.campo_funil]) : false;
    return { e, feito, naoAplica: !!d.sem_retorno_fisico && !!e.nao_aplica_sem_retorno, sugerida: e.codigo === "nf_resolvida" && !feito && !!d.nf_retorno_sugerida };
  });
  const atual = etapaAtual(passos);
  const vencido = estadoPostagem(d, prazoPostagem).vencido || !!statusEtiqueta(d as never)?.expirada;
  return (
    <ol className="flex w-full items-start" aria-label="Evolução da devolução">
      {passos.map(({ e, feito, naoAplica, sugerida }, idx) => {
        const alerta = e.codigo === "reversa" && vencido && !feito;
        const ehAtual = idx === atual;
        const campoData = DATA_ETAPA[e.codigo];
        const data = campoData ? (d[campoData] as string | null) : null;
        return (
          <li key={e.codigo} className="relative flex min-w-0 flex-1 flex-col items-center text-center" title={naoAplica && extravio ? "Não se aplica · extravio" : e.descricao ?? undefined}>
            {idx > 0 && <span aria-hidden className={cn("absolute right-1/2 top-[7px] h-0.5 w-full -translate-x-2", passos[idx - 1].feito ? "bg-primary" : "bg-border")} />}
            <span className={cn("relative z-10 h-4 w-4 rounded-full border-2",
              alerta ? "border-destructive bg-destructive"
                : naoAplica ? "border-dashed border-muted-foreground/40 bg-background"
                : feito ? "border-primary bg-primary"
                : sugerida ? "border-warning bg-warning"
                : "border-border bg-muted",
              ehAtual && !alerta && "ring-2 ring-primary ring-offset-2 ring-offset-background")} />
            <span className={cn("mt-1.5 line-clamp-2 px-0.5 text-[11px] leading-tight sm:text-xs",
              alerta ? "font-medium text-destructive" : ehAtual ? "font-medium text-foreground" : feito ? "text-foreground" : "text-muted-foreground")}>{e.rotulo}</span>
            {naoAplica && extravio ? <span className="text-[10px] text-muted-foreground">não se aplica · extravio</span>
              : data && <span className="text-[10px] text-muted-foreground">{fmtDiaMes(data)}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function PedidoBlingNumero({ numero }: { numero: string | null | undefined }) {
  async function copiar() {
    if (!numero) return;
    try {
      await navigator.clipboard.writeText(numero);
      toast.success("Copiado");
    } catch (error) {
      toast.error(formatError(error));
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      <span>Pedido Bling nº {numero ?? "—"}</span>
      {numero && <TooltipProvider><Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label="Copiar número do pedido Bling" onClick={() => void copiar()}>
            <Copy className="h-3.5 w-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Copiar número do pedido Bling</TooltipContent>
      </Tooltip></TooltipProvider>}
    </div>
  );
}

export default function RetornoDevolucao() {
  const qc = useQueryClient();
  const funilQ = useQuery({
    queryKey: QK_FUNIL,
    queryFn: async () => {
      const out: Funil[] = [];
      for (let de = 0; ; de += 1000) {
        const { data, error } = await sb.from("vw_devolucao_funil").select("*").order("criado_em", { ascending: false }).order("id").range(de, de + 999);
        if (error) throw error;
        out.push(...((data ?? []) as Funil[]));
        if (!data || data.length < 1000) break;
      }
      return out;
    },
  });
  // DIMENSÃO VIA TABELA (27/10/2026): o selo da lista mostra o rótulo de devolucao_finalidade.
  const rotulosFinalidadeQ = useQuery({
    queryKey: ["devolucao_finalidade"],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await sb.from("devolucao_finalidade").select("codigo, rotulo");
      if (error) throw error;
      return new Map(((data ?? []) as { codigo: string; rotulo: string }[]).map((f) => [f.codigo, f.rotulo]));
    },
  });
  // A view do funil não expõe finalidade; buscamos só as devoluções cuja finalidade difere de 'devolucao'.
  const finalidadeQ = useQuery({
    queryKey: [...QK_FUNIL, "finalidade"],
    queryFn: async () => {
      const { data, error } = await sb.from("devolucao").select("id, finalidade").neq("finalidade", "devolucao");
      if (error) throw error;
      return new Map(((data ?? []) as { id: string; finalidade: string }[]).map((x) => [x.id, x.finalidade]));
    },
  });
  const etapasQ = useQuery({
    queryKey: ["devolucao_etapa"],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await sb.from("devolucao_etapa")
        .select("codigo, rotulo, ordem, natureza, descricao, obrigatoria_encerramento, campo_funil, nao_aplica_sem_retorno")
        .eq("ativo", true)
        .order("ordem");
      if (error) throw error;
      return (data ?? []) as Etapa[];
    },
  });
  const statusQ = useQuery({
    queryKey: ["devolucao_status"],
    queryFn: async () => {
      const { data, error } = await sb.from("devolucao_status").select("codigo, rotulo, eh_final");
      if (error) throw error;
      return (data ?? []) as { codigo: string; rotulo: string; eh_final: boolean }[];
    },
  });
  const reembolsosQ = useDevolucoesVD();
  const reembolsosLojaQ = useReembolsosLoja();
  const reembolsosLojaSemDevolucao = (reembolsosLojaQ.data ?? []).filter((r) => r.situacao === "sem_devolucao").length;
  const statusMap = useMemo(() => new Map((statusQ.data ?? []).map((s) => [s.codigo, s])), [statusQ.data]);
  // Aberta = status com eh_final=false na dimensão (inclui retorno_concluido).
  const ehAberta = (d: Funil) => statusMap.get(statusDe(d))?.eh_final !== true;
  const rotuloStatus = (d: Funil) => statusMap.get(statusDe(d))?.rotulo ?? (statusDe(d) || "—");
  const pendQ = useDevolucoesRetornoPendente();
  const [abaSolicitada, setAba] = useAbaUrl("funil");
  const permGarantias = usePodeVerAba("tela.devolucoes_garantias");
  const garantiasQ = useGarantiaCasos(permGarantias.podeVer);
  const garantiasAbertas = (garantiasQ.data ?? []).filter(garantiaAberta).length;
  const garantiaPorDevolucao = useMemo(() => new Map((garantiasQ.data ?? []).filter((c) => c.devolucao_id).map((c) => [c.devolucao_id as string, c])), [garantiasQ.data]);
  const permNfRetorno = usePodeVerAba("tela.fin_devolucao");
  const nfRetornoQ = useContagemNfRetorno(permNfRetorno.podeVer && !permNfRetorno.carregando);
  const aba = abaNfRetornoPermitida(abaSolicitada, permNfRetorno.podeVer, permNfRetorno.carregando);
  useEffect(() => {
    if (aba !== abaSolicitada) setAba(aba);
  }, [aba, abaSolicitada, setAba]);

  // DUAS ABAS (27/10/2026): a aba de devoluções só mostra finalidade 'devolucao'; correções de NF têm aba própria.
  const devolucoes = useMemo(() => (funilQ.data ?? []).filter((d) => !finalidadeQ.data?.has(d.id)), [funilQ.data, finalidadeQ.data]);
  const ehFinalStatus = useMemo(() => (s: string | null) => statusMap.get(String(s ?? ""))?.eh_final === true, [statusMap]);
  const correcoesQ = useCorrecoesNf();
  const correcoesAbertas = contarCorrecoesAbertas(correcoesQ.data, ehFinalStatus);
  const nfResolvidaMap = useMemo(() => new Map((funilQ.data ?? []).map((d) => [d.id, !!d.e5_nf_resolvida])), [funilQ.data]);
  const rotuloFin = (c: string, padrao: string) => rotulosFinalidadeQ.data?.get(c) ?? padrao;
  const etapas = etapasQ.data ?? [];
  // Prazo para o cliente postar a reversa: vem da regra do processo (nada fixo no código).
  const prazoPostagemQ = useQuery({
    queryKey: ["processo_regra", "DEV-PRZ-SEM-POSTAGEM"],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await sb.from("processo_regra").select("valor").eq("codigo", "DEV-PRZ-SEM-POSTAGEM").eq("ativo", true).maybeSingle();
      if (error) throw error;
      return data?.valor == null ? null : Number(data.valor);
    },
  });
  const prazoPostagem = prazoPostagemQ.data ?? null;
  const pendMap = useMemo(() => new Map((pendQ.data ?? []).map((p) => [p.devolucao_id, p])), [pendQ.data]);

  // TELA-LEMBRA-ONDE-EU-ESTAVA: busca (`q`, link antigo), canal, só abertas e página na URL.
  const [nav, setNav] = useEstadoTela({ q: "", canal: "todos", fin: false, card: "", pagina: 1, cor: "abertas", detalhe: "", tr_foco: "" }, { replaceKeys: ["q"] });
  const busca = nav.q;
  const setBusca = (v: string) => setNav({ q: v });
  const canal = nav.canal as "todos" | "b2b" | "b2c" | "site_sp";
  const setCanal = (v: "todos" | "b2b" | "b2c" | "site_sp") => setNav({ canal: v });
  // Em andamento por padrão; finalizado = devolucao_status.eh_final na dimensão.
  const soAbertas = !nav.fin;
  const setMostrarFinalizados = (v: boolean) => setNav({ fin: v });
  const cardAtivo = nav.card as "" | "abertas" | "paradas";
  const clicarCard = (c: "abertas" | "paradas") => setNav({ card: cardAtivo === c ? "" : c });
  const expandido = nav.detalhe || null;
  const pedidoAndamentoQ = useQuery({
    queryKey: ["processos", "andamento-pedido-devolucao", expandido],
    enabled: !!expandido,
    queryFn: async () => {
      if (!expandido) return null;
      const { data, error } = await supabase.from("devolucao").select("pedido_id").eq("id", expandido).single();
      if (error) throw error;
      return data.pedido_id;
    },
  });
  const naoEntregueQ = useEstadoNaoEntregue(expandido);
  // CANCEL-BONIFICADO: "Sem ressarcimento (nada pago)" só quando nada foi pago no pedido.
  const nadaPagoQ = useQuery({
    queryKey: ["fn_pedido_nada_pago", pedidoAndamentoQ.data],
    enabled: !!pedidoAndamentoQ.data,
    queryFn: async () => {
      const { data, error } = await sb.rpc("fn_pedido_nada_pago", { p_pedido_id: pedidoAndamentoQ.data });
      if (error) throw error;
      return data === true;
    },
  });
  const extravioQ = useExtravio(expandido);
  const itensGavetaQ = useItensDevolucao(expandido);
  const procTarefasQ = useProcessoTarefas();
  const procPorCaso = useMemo(() => agruparAbertasPorCaso(procTarefasQ.data), [procTarefasQ.data]);
  const linhaAbertaRef = useRef<string | null>(null);
  if (expandido) linhaAbertaRef.current = expandido;
  const setExpandido = (id: string | null) => setNav({ detalhe: id ?? "", tr_foco: id ? "" : expandido ?? "" });
  const [conferirId, setConferirId] = useState<string | null>(null);
  const [receber, setReceber] = useState<Funil | null>(null);
  const [reversa, setReversa] = useState<Funil | null>(null);
  const [estornar, setEstornar] = useState<Funil | null>(null);
  const [decidir, setDecidir] = useState<{ d: Funil; desfecho: string } | null>(null);
  const [vincular, setVincular] = useState<Funil | null>(null);
  const [editarDecl, setEditarDecl] = useState<{ d: Funil; preenchido: ItemDeclaracao[] | null } | null>(null);
  // nf_dev_status não está no funil: lê só as devoluções que já têm NF de devolução.
  const nfDevQ = useQuery({
    queryKey: [...QK_FUNIL, "nf_dev_status"],
    queryFn: async () => {
      const { data, error } = await sb.from("devolucao").select("id,nf_dev_status").not("nf_dev_status", "is", null);
      if (error) throw error;
      return new Map(((data ?? []) as { id: string; nf_dev_status: string }[]).map((r) => [r.id, r.nf_dev_status]));
    },
  });
  const editavel = (d: Funil) => nfDevQ.isSuccess && podeEditarDeclaracao({ ...d, nf_dev_status: nfDevQ.data.get(d.id) ?? null });
  // DEV-TRS-AUTO: situação da TRS de retorno (decidida no banco) para a linha da Eva.
  const trsQ = useQuery({
    queryKey: [...QK_FUNIL, "trs_retorno"],
    queryFn: async () => {
      const { data, error } = await sb.from("vw_devolucao_trs_retorno").select("id,trs_numero,situacao,nf_numero,erro");
      if (error) throw error;
      return new Map(((data ?? []) as TrsRetorno[]).map((r) => [r.id, r]));
    },
  });
  // REENVIO-B2C: etapa do reenvio por devolução (vw_devolucao_reenvio).
  const reenviosQ = useReenvios();
  const [acaoId, setAcaoId] = useState<string | null>(null);
  const acaoLinha = async (id: string, nome: string, args: Record<string, unknown>, msg: string) => {
    setAcaoId(id);
    try {
      await rpc(nome, args);
      toast.success(msg);
      await invalidar();
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setAcaoId(null);
    }
  };
  const pagina = nav.pagina;
  const setPagina = (v: number) => setNav({ pagina: v });
  const [tamanhoPagina, setTamanhoPagina] = useState(() => lerTamanhoPaginaSalvo(CHAVE_PAGINA_DEVOLUCAO));

  const primeiraRender = useRef(true);
  useEffect(() => {
    if (primeiraRender.current) { primeiraRender.current = false; return; }
    setPagina(1);
  }, [busca, canal, soAbertas, cardAtivo]); // eslint-disable-line react-hooks/exhaustive-deps

  const kpisRef = useRef<HTMLDivElement>(null);
  const [alturaKpis, setAlturaKpis] = useState(0);
  useEffect(() => {
    const el = kpisRef.current;
    if (!el) return;
    const medir = () => setAlturaKpis(el.offsetHeight);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return devolucoes.filter((d) => {
      if (canal !== "todos" && d.canal !== canal) return false;
      if (soAbertas && !ehAberta(d)) return false;
      if (cardAtivo && !ehAberta(d)) return false;
      if (cardAtivo === "paradas" && (d.dias_desde ?? 0) <= 30) return false;
      if (!q) return true;
      const p = pendMap.get(d.id);
      return (
        d.numero?.toLowerCase().includes(q) || d.pedido_ref?.toLowerCase().includes(q) ||
        d.cliente?.toLowerCase().includes(q) || d.rastreio_efetivo?.toLowerCase().includes(q) ||
        p?.nf?.toLowerCase().includes(q) ||
        p?.itens.some((i) => i.sku.toLowerCase().includes(q) || i.nome_comercial?.toLowerCase().includes(q))
      );
    });
  }, [devolucoes, busca, canal, soAbertas, cardAtivo, pendMap, statusMap]);

  const totalPaginas = Math.max(1, Math.ceil(filtrados.length / tamanhoPagina));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const paginaItens = filtrados.slice((paginaAtual - 1) * tamanhoPagina, paginaAtual * tamanhoPagina);
  useFocoAoVoltar({ pronto: !expandido && !funilQ.isLoading, idsVisiveis: paginaItens.map((d) => d.id), focoParam: "tr_foco" });
  const blingIds = [...new Set([...paginaItens.map((d) => d.id), ...(expandido ? [expandido] : []), ...(reversa ? [reversa.id] : [])])].sort();
  const blingNumerosQ = useQuery({
    queryKey: [...QK_FUNIL, "bling-pedido-numero", blingIds],
    enabled: blingIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("devolucao")
        .select("id,bling_pedido_numero").in("id", blingIds);
      if (error) throw error;
      return new Map((data ?? []).map((d) => [d.id, d.bling_pedido_numero]));
    },
  });

  const abertas = devolucoes.filter(ehAberta);
  const paradas = abertas.filter((d) => (d.dias_desde ?? 0) > 30).length;
  const totalUnidades = devolucoes.reduce((s, d) => s + Number(d.qtd_pendente ?? 0), 0);
  const totalValor = (pendQ.data ?? []).reduce((s, p) => s + p.valor_custo_pendente, 0);
  const reembolsosPendentes = (reembolsosQ.data ?? []).filter((d) => !d.devolucao_id && DEVOLUCAO_ATIVA.has(d.status)).length;

  const invalidar = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: QK_FUNIL }),
      qc.invalidateQueries({ queryKey: ["devolucao-retorno-pendente"] }),
    ]);
  };

  const conferir = conferirId ? pendMap.get(conferirId) ?? null : null;
  const isFetching = funilQ.isFetching || pendQ.isFetching;

  const detalhe = (funilQ.data ?? []).find((d) => d.id === expandido);
  const renderDetalhe = (d: Funil) => {
    const p = pendMap.get(d.id); // botão Conferir: continua na view de pendência
    return <>
      <SheetHeader className="shrink-0 border-b px-4 pb-4 pt-5 pr-12 text-left sm:px-6 sm:pr-12">
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {d.numero ?? "Devolução"}<IconeGarantia caso={garantiaPorDevolucao.get(d.id)} /><SeloProcessoTarefa tarefas={procPorCaso.get(`devolucao:${d.id}`) ?? []} />
        </SheetTitle>
        <SheetDescription className="break-words">Pedido {d.pedido_ref ?? "—"} · {d.cliente ?? "—"}</SheetDescription>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          <span className="break-words">{d.motivo_exibicao ?? "—"}</span>
          <span title={fmtDataHora(d.criado_em)}>{fmtDataCurta(d.criado_em)} · {formatNum(d.dias_desde)} d</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {!d.e3_recebida && ehAberta(d) ? (
            <Button size="sm" className="gap-2" onClick={() => setReceber(d)}><PackageCheck className="h-4 w-4" />Receber</Button>
          ) : d.e3_recebida && !d.e4_conferida ? (
            <Button size="sm" className="gap-2" disabled={!p} title={p ? undefined : "Sem itens pendentes de conferência para esta devolução"}
              onClick={() => setConferirId(d.id)}><Undo2 className="h-4 w-4" />Conferir</Button>
          ) : null}
        </div>
        <div className="pt-2"><FunilStepper d={d} etapas={etapas} prazoPostagem={prazoPostagem} extravio={!!extravioQ.data?.extravio_em} /></div>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        <div className="grid min-w-0 grid-cols-1 gap-5 text-sm md:grid-cols-2">
                            <div className="min-w-0 space-y-2 border-t pt-4">
                              <div className="text-xs font-medium text-muted-foreground">Logística reversa</div>
                              <PedidoBlingNumero numero={blingNumerosQ.data?.get(d.id)} />
                              {d.rastreio_efetivo ? (
                                <>
                                  <div className="font-mono">{d.rastreio_efetivo}</div>
                                  {(() => {
                                    const ep = estadoPostagem(d, prazoPostagem);
                                    const et = d.reversa_origem && !d.e3_recebida ? statusEtiqueta(d as never) : null;
                                    const blocoCancelar = ep.vencido && <Alert variant="destructive" className="py-2"><AlertDescription className="space-y-2 text-xs">
                                        <p>Prazo de postagem vencido ({formatNum(prazoPostagem)} dias). Se o cliente não vai devolver, cancele a devolução.</p>
                                        <CancelarDevolucao devolucaoId={d.id} numero={d.numero} motivoInicial={`Cliente não postou a reversa em ${formatNum(prazoPostagem)} dias`}
                                          onCancelou={async () => { await invalidar(); setExpandido(null); }}
                                          renderTrigger={({ abrir, desabilitado, bloqueio }) => <Button size="sm" variant="destructive" disabled={desabilitado} title={bloqueio ?? undefined} onClick={abrir}>Cancelar devolução</Button>} />
                                      </AlertDescription></Alert>;
                                    if (et) return <>
                                      <div className={et.destaque ? "font-medium text-destructive" : "text-muted-foreground"}>{et.texto} · {d.reversa_origem}</div>
                                      <div className="text-xs text-muted-foreground">aberta há {formatNum(ep.dias)} dias · consultado há {et.consultado}</div>
                                      {blocoCancelar}
                                    </>;
                                    if (!ep.aguardando) return <div className="text-muted-foreground">{d.rastreio_status ?? "Sem status de rastreio"}{d.reversa_origem ? ` · ${d.reversa_origem}` : ""}</div>;
                                    return <>
                                      <div className={ep.vencido ? "font-medium text-destructive" : "text-muted-foreground"}>{ep.vencido ? "Prazo de postagem vencido" : "Aguardando postagem do cliente"} · aberta há {formatNum(ep.dias)} dias · {d.reversa_origem}</div>
                                      {ep.vencido && <Alert variant="destructive" className="py-2"><AlertDescription className="space-y-2 text-xs">
                                        <p>Prazo de postagem vencido ({formatNum(prazoPostagem)} dias). Se o cliente não vai devolver, cancele a devolução.</p>
                                        <CancelarDevolucao devolucaoId={d.id} numero={d.numero} motivoInicial={`Cliente não postou a reversa em ${formatNum(prazoPostagem)} dias`}
                                          onCancelou={async () => { await invalidar(); setExpandido(null); }}
                                          renderTrigger={({ abrir, desabilitado, bloqueio }) => <Button size="sm" variant="destructive" disabled={desabilitado} title={bloqueio ?? undefined} onClick={abrir}>Cancelar devolução</Button>} />
                                      </AlertDescription></Alert>}
                                    </>;
                                  })()}
                                </>
                              ) : naoEntregueQ.data?.nao_entregue ? null : (
                                <Button size="sm" variant="outline" onClick={() => setReversa(d)}>Registrar etiqueta reversa</Button>
                              )}
                              <div><NaoEntregueControle devolucaoId={d.id} estado={naoEntregueQ.data} /></div>
                              {d.frete_reverso_por_conta && <div className="text-xs text-muted-foreground">Frete por conta: {d.frete_reverso_por_conta}</div>}
                            </div>
                            <div className="min-w-0 space-y-2 border-t pt-4">
                              <div className="text-xs font-medium text-muted-foreground">Financeiro</div>
                              {d.desfecho === "sem_ressarcimento" ? (
                                <div>{rotuloFinanceiroDevolucao(d.desfecho, d.e6_ressarcida)}</div>
                              ) : d.canal === "site_sp" ? (
                                <div className="text-muted-foreground">Ressarcimento abaixo · {rotuloStatus(d)}</div>
                              ) : d.canal === "b2c" ? (
                                d.refund_ok
                                  ? <Badge variant="outline" className="bg-success/10 text-success border-success/20 font-normal">Reembolsado {formatBRL(d.refund_valor ?? 0)} na loja</Badge>
                                  : <Badge variant="outline" className="bg-muted text-muted-foreground font-normal">Sem reembolso na loja</Badge>
                              ) : (
                                <>
                                  <div>Crédito: {d.valor_credito != null ? formatBRL(d.valor_credito) : "—"}</div>
                                  <div className="text-muted-foreground">Desfecho: {rotuloFinanceiroDevolucao(d.desfecho, d.e6_ressarcida)} · {rotuloStatus(d)}</div>
                                </>
                              )}
                              {d.canal !== "b2b" && (
                                <BannerDivergenciaLoja devolucaoId={d.id} podeAjustar={editavel(d)} onAjustar={(itens) => setEditarDecl({ d, preenchido: itens })} />
                              )}
                              {d.desfecho && d.desfecho !== "nenhum" && d.desfecho !== "sem_ressarcimento" && <div className="text-xs text-muted-foreground">Desfecho: {DESFECHO_ROTULO[d.desfecho] ?? d.desfecho}</div>}
                              <TitulosPedidoDevolucao pedidoId={naoEntregueQ.data?.pedido_id} />
                              {d.desfecho === "nenhum" && !["encerrada", "cancelada"].includes(d.status_efetivo ?? d.status ?? "") && (
                                <div className="space-y-1 pt-1">
                                  <div className="text-xs font-medium">Decidir desfecho</div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {DESFECHO_BOTOES.filter((b) => !b.soB2b || d.canal === "b2b").map((b) => (
                                      <Button key={b.codigo} size="sm" variant="outline" onClick={() => setDecidir({ d, desfecho: b.codigo })}>{b.rotulo}</Button>
                                    ))}
                                    {podeSemRessarcimento({ desfecho: d.desfecho, status: d.status_efetivo ?? d.status, nadaPago: nadaPagoQ.data }) && (
                                      <Button size="sm" variant="outline" onClick={() => setDecidir({ d, desfecho: "sem_ressarcimento" })}>{DESFECHO_ROTULO.sem_ressarcimento}</Button>
                                    )}
                                  </div>
                                </div>
                              )}
                              <DeclararExtravio devolucaoId={d.id} estado={extravioQ.data} onMudou={invalidar} />
                              <AcoesAdminDevolucao devolucao={{ id: d.id, numero: d.numero, canal: d.canal, desfecho: d.desfecho, motivo_codigo: d.motivo_codigo ?? null, encerrada: ["encerrada", "cancelada"].includes(d.status_efetivo ?? d.status ?? "") }} onMudou={invalidar} />
                              <LiberarCreditoDevolucao devolucao={{ id: d.id, canal: d.canal, desfecho: d.desfecho, haver_id: d.haver_id, status: d.status_efetivo ?? d.status }} onLiberado={invalidar} />
                              {reenviosQ.data?.get(d.id) && <ReenvioPainel r={reenviosQ.data.get(d.id)!} onMudou={invalidar} />}
                              {mostrarRessarcimentoExtrato(d) && <RessarcimentoExtrato key={d.id} devolucaoId={d.id} movimentoId={d.ressarcimento_mov_id ?? null} valor={d.valor_credito} />}
                            </div>
                            <div className="min-w-0 space-y-2 border-t pt-4">
                              <div className="text-xs font-medium text-muted-foreground">Recebimento</div>
                              {d.sem_retorno_fisico ? (
                                <div className="text-muted-foreground">Sem retorno físico</div>
                              ) : d.e3_recebida ? (
                                <>
                                  <div>{d.destino_codigo ?? "—"} · {fmtDataHora(d.recebido_em)}</div>
                                  {d.exige_transferencia_cd && d.recebido_em != null && trsQ.data?.get(d.id) && (() => {
                                    const trs = trsQ.data?.get(d.id);
                                    if (!trs) return null;
                                    const l = linhaTrsRetorno(trs);
                                    const cor = l.tom === "ok" ? "text-success" : l.tom === "erro" ? "text-destructive" : "text-warning";
                                    return (
                                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                        <span className={cor}>{l.texto}</span>
                                        {l.podeTentar && (
                                          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={acaoId === d.id}
                                            onClick={() => void acaoLinha(d.id, "fn_devolucao_trs_retorno_tentar", { p_devolucao_id: d.id }, "Transferência de retorno criada.")}>Tentar de novo</Button>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  {d.exige_transferencia_cd && d.recebido_em != null && (
                                    d.transferencia_ok ? (
                                      <Badge variant="outline" className="bg-success/10 text-success border-success/20 font-normal">{d.transferencia_numero ?? "TRS"}</Badge>
                                    ) : d.transferencia_pedido_id ? (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge variant="outline" className="bg-warning/10 text-warning border-warning/20 font-normal">{d.transferencia_numero ?? "TRS"} vinculada · aguardando NF</Badge>
                                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={acaoId === d.id}
                                          onClick={() => void acaoLinha(d.id, "vincular_transferencia_devolucao", { p_devolucao_id: d.id, p_transferencia_pedido_id: null }, "Transferência desvinculada.")}>Desvincular</Button>
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Badge variant="outline" className="bg-warning/10 text-warning border-warning/20 font-normal">Transferência CD pendente</Badge>
                                          </TooltipTrigger>
                                          <TooltipContent className="max-w-xs">
                                            Retorno físico no SITE-SP de venda emitida por SC — emitir transferência SC→SP (CFOP 6152) para fechar o fiscal.
                                          </TooltipContent>
                                        </Tooltip>
                                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setVincular(d)}>Vincular transferência</Button>
                                      </div>
                                    )
                                  )}
                                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setEstornar(d)}>Estornar recebimento</Button>
                                </>
                              ) : <div className="text-muted-foreground">Ainda não recebida</div>}
                            </div>
                              <GarantiaDaDevolucao devolucaoId={d.id} />
                              {(d.fiscal_acao || d.nf_vinculo_sugerido_id || d.nf_vinculo_confirmado) && (
                                <div className="min-w-0 space-y-2 border-t pt-4">
                                  <div className="text-xs font-medium text-muted-foreground">Fiscal</div>
                                  {d.fiscal_acao === "nf_devolucao" && <EmitenteNfRetorno key={d.id} devolucaoId={d.id} onMudou={invalidar} />}
                                  <BlocoFiscalDevolucao devolucaoId={d.id} nfResolvida={d.e5_nf_resolvida} vinculoSugeridoId={d.nf_vinculo_sugerido_id} nfRetornoSugerida={d.nf_retorno_sugerida} grauSugerido={d.grau_sugerido ?? null} onMudou={invalidar} />
                                  <NfPerdaCard estado={extravioQ.data} />
                                  {nfDevQ.data?.get(d.id) === "autorizada" && ehAberta(d) && <EnviarNfXpm devolucaoId={d.id} onMudou={invalidar} />}
                                </div>
                              )}
                          {(procPorCaso.get(`devolucao:${d.id}`) ?? []).length > 0 && (
                            <div className="min-w-0 space-y-2 border-t pt-4 text-sm">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-muted-foreground">Processo</span>
                                <Link to="/tarefas/fila" className="text-xs text-primary underline-offset-2 hover:underline">ver na fila</Link>
                              </div>
                              {(procPorCaso.get(`devolucao:${d.id}`) ?? []).map((p) => (
                                <div key={p.tarefa_id} className={`flex flex-wrap gap-x-3 text-xs ${p.atrasada ? "text-destructive" : ""}`}>
                                  <span className="font-medium">{p.passo_nome}</span>
                                  <span>{p.area_nome ?? "—"}</span>
                                  <span>prazo {fmtPrazoCurto(p.prazo_data)}{p.atrasada ? " · atrasada" : ""}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="min-w-0 space-y-2 border-t pt-4">
                            <h3 className="text-xs font-medium text-muted-foreground">Andamento</h3>
                            {pedidoAndamentoQ.isLoading ? <p className="text-xs text-muted-foreground">Carregando andamento…</p> : pedidoAndamentoQ.isError ?
                              <p className="text-xs text-destructive">{formatError(pedidoAndamentoQ.error)}</p> :
                              <AndamentoCaso caso={{ casoId: d.id, devolucaoId: d.id, pedidoId: pedidoAndamentoQ.data }} />}
                          </div>
                          {d.canal === "site_sp" && (
                            <div className="md:col-span-2 min-w-0 space-y-2 border-t pt-4">
                              <div className="text-xs font-medium text-muted-foreground">Ressarcimento</div>
                              <CancelamentoReembolsoPainel devolucaoId={d.id} aguardandoConferencia={!d.sem_retorno_fisico && !d.e4_conferida} />
                            </div>
                          )}

        </div>
        <div className="mt-5 space-y-5">
          <ItensGavetaDevolucao key={d.id} itens={itensGavetaQ.data ?? []} skus={d.skus} declarada={d.qtd_declarada} retornada={d.qtd_retornada}
            acao={editavel(d) ? <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setEditarDecl({ d, preenchido: null })}>Editar declaração</Button> : undefined} />
                          {ehAberta(d) && (
                            <div className="flex flex-wrap items-center gap-2 border-t pt-4 text-sm">
                              <span className="text-xs font-medium text-muted-foreground">Para encerrar</span>
                              <Badge variant="outline" className="font-normal">{rotuloStatus(d)}</Badge>
                              {(d.pendencias_encerramento ?? []).map((pz) => (
                                <Badge key={pz} variant="outline" className="bg-warning/10 text-warning border-warning/20 font-normal">{pz}</Badge>
                              ))}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="ml-auto inline-flex">
                                    <Button size="sm" variant="outline" className="h-7"
                                      disabled={acaoId === d.id || (d.pendencias_encerramento ?? []).length > 0}
                                      onClick={() => void acaoLinha(d.id, "encerrar_devolucao", { p_devolucao_id: d.id }, "Devolução encerrada.")}>
                                      {acaoId === d.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Encerrar
                                    </Button>
                                  </span>
                                </TooltipTrigger>
                                {(d.pendencias_encerramento ?? []).length > 0 && (
                                  <TooltipContent>Falta: {(d.pendencias_encerramento ?? []).join(" · ")}</TooltipContent>
                                )}
                              </Tooltip>
                              <CancelarDevolucao key={d.id} devolucaoId={d.id} numero={d.numero} onCancelou={async () => { await invalidar(); setExpandido(null); }} />
                            </div>
                          )}

        </div>
      </div>
    </>;
  };

  return (
    <PageShell variant="dados" className="animate-casa-fade-in">
      <TooltipProvider delayDuration={150}>
      <div style={{ "--fila-topo-colado": `${ALTURA_CASA_HEADER + alturaKpis}px` } as CSSProperties}>
        <CasaPageHeader
          breadcrumb={[{ label: "Casa", to: "/" }, { label: "SOPs" }, { label: "Produto" }, { label: "Estoque" }, { label: "Devoluções e Correções de NF" }]}
          title="Devoluções e Correções de NF"
          subtitle={aba === "reembolsos-loja" ? "O dinheiro que voltou ao cliente pela loja: valor, meio, se o estorno já caiu e a devolução correspondente." : aba === "nf-retorno" ? "Notas de retorno que apontam para uma venda nossa: confirme se a devolução é parcial ou se anula a venda." : aba === "reembolso" ? "Sem NF: pedido pago e não faturado — só o dinheiro volta." : aba === "correcoes" ? "Correções fiscais: a NF original é anulada e o SNCF gera a NF nova no Bling para o Fiscal transmitir." : aba === "funil" ? "Com NF: da abertura ao encerramento — produto e nota voltam." : "Funil completo: da abertura ao encerramento. Retorno parcial é normal."}
          actions={
            <div className="flex items-center gap-2">
              <DeclararCancelamentoDialog
                trigger={<Button size="sm" className="gap-2"><Undo2 className="h-4 w-4" />Cancelar / Devolver pedido</Button>}
                onConcluido={() => { void funilQ.refetch(); void pendQ.refetch(); }}
              />
              <Button variant="outline" size="sm" onClick={() => { void funilQ.refetch(); void pendQ.refetch(); }} disabled={isFetching} className="gap-2">
                <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />Atualizar
              </Button>
            </div>
          }
        />

        <Tabs value={aba} onValueChange={setAba}>
          <TabsList>
            <TabsTrigger value="funil">{rotuloFin("devolucao", "Devoluções")}{abertas.length > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{abertas.length}</Badge>}</TabsTrigger>
            <TabsTrigger value="correcoes">{rotuloFin("refaturar", "Correções de NF")}{correcoesAbertas > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{correcoesAbertas}</Badge>}</TabsTrigger>
            <TabsTrigger value="reembolso">Cancelamento sem NF{reembolsosPendentes > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{reembolsosPendentes}</Badge>}</TabsTrigger>
            <TabsTrigger value="reembolsos-loja">Reembolsos da loja{reembolsosLojaSemDevolucao > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{reembolsosLojaSemDevolucao}</Badge>}</TabsTrigger>
            <AbaPermitida slug="tela.devolucoes_garantias">
              <TabsTrigger value="garantias">Garantias{garantiasAbertas > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{garantiasAbertas}</Badge>}</TabsTrigger>
            </AbaPermitida>
            <AbaPermitida slug="tela.fin_devolucao">
              <TabsTrigger value="nf-retorno">NF de retorno{(nfRetornoQ.data ?? 0) > 0 && <Badge variant="secondary" className="ml-2 font-normal tabular-nums">{nfRetornoQ.data}</Badge>}</TabsTrigger>
            </AbaPermitida>
          </TabsList>
          <TabsContent value="funil" className="mt-4">
        <div ref={kpisRef} className="sticky top-16 z-20 -mx-6 grid grid-cols-2 gap-3 bg-background px-6 py-2 lg:grid-cols-4">
          <div role="button" tabIndex={0} aria-pressed={cardAtivo === "abertas"} onClick={() => clicarCard("abertas")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); clicarCard("abertas"); } }} className={cn("cursor-pointer rounded-md border bg-card p-4 transition-colors hover:bg-muted/50", cardAtivo === "abertas" && "ring-2 ring-primary")}><div className="text-xs text-muted-foreground">Devoluções abertas</div><div className="text-2xl font-medium tabular-nums">{formatNum(abertas.length)}</div></div>
          <div role="button" tabIndex={0} aria-pressed={cardAtivo === "paradas"} onClick={() => clicarCard("paradas")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); clicarCard("paradas"); } }} className={cn("cursor-pointer rounded-md border bg-card p-4 transition-colors hover:bg-muted/50", cardAtivo === "paradas" && "ring-2 ring-primary")}><div className="text-xs text-muted-foreground">Paradas há +30d</div><div className="text-2xl font-medium tabular-nums">{formatNum(paradas)}</div></div>
          <div className="rounded-md border bg-card p-4"><div className="text-xs text-muted-foreground">Unidades pendentes</div><div className="text-2xl font-medium tabular-nums">{formatNum(totalUnidades)}</div></div>
          <div className="rounded-md border bg-card p-4"><div className="text-xs text-muted-foreground">Custo parado</div><div className="text-2xl font-medium tabular-nums">{formatBRL(totalValor)}</div></div>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <FilterInput value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por devolução, pedido, cliente, NF, SKU ou produto" className="pl-9" />
          </div>
          <ToggleGroup type="single" size="sm" variant="outline" value={canal} onValueChange={(v) => v && setCanal(v as typeof canal)}>
            <ToggleGroupItem value="todos">Todos</ToggleGroupItem>
            <ToggleGroupItem value="b2b">B2B</ToggleGroupItem>
            <ToggleGroupItem value="b2c">B2C</ToggleGroupItem>
            <ToggleGroupItem value="site_sp">Site SP</ToggleGroupItem>
          </ToggleGroup>
          <label className="flex items-center gap-2 text-sm"><Switch checked={!soAbertas} onCheckedChange={setMostrarFinalizados} />Mostrar finalizados</label>
          <span className="text-xs text-muted-foreground ml-auto">{formatNum(abertas.length)} em andamento · {formatNum(devolucoes.length - abertas.length)} finalizados</span>
        </div>

        {(funilQ.isError || etapasQ.isError || pendQ.isError || blingNumerosQ.isError || prazoPostagemQ.isError) && (
          <Alert variant="destructive" className="mb-4"><AlertDescription>{formatError(funilQ.error ?? etapasQ.error ?? pendQ.error ?? blingNumerosQ.error ?? prazoPostagemQ.error)}</AlertDescription></Alert>
        )}

        <div className="rounded-md border bg-card">
          <Table containerClassName="overflow-visible">
            <TableHeader>
              <TableRow className={LINHA_CABECALHO_COLADO}>
                <TableHead className="w-8" />
                <TableHead className="w-[190px]">Devolução</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead className="w-[80px] whitespace-nowrap">Data</TableHead>
                <TableHead className="w-[80px] text-right">Dias</TableHead>
                <TableHead className="group w-[150px]">
                  <span className="inline-flex items-center gap-1">
                    Funil
                    <InfoMetrica rotulo="Funil da devolução" ariaLabel="Como ler o funil">
                      <div className="space-y-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">O que é</div>
                          <div className="mt-0.5">As {etapas.length} etapas da devolução, da abertura ao encerramento. Cada bolinha é uma etapa.</div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Etapas</div>
                          <ol className="mt-0.5 space-y-1">
                            {etapas.map((etapa, idx) => (
                              <li key={etapa.codigo}>
                                <span className="font-medium">{idx + 1}. {etapa.rotulo}</span>
                                {etapa.obrigatoria_encerramento && (
                                  <Badge variant="outline" className="ml-1.5 h-4 px-1 py-0 align-middle text-[9px] font-normal text-muted-foreground">obrigatória</Badge>
                                )}
                                {etapa.descricao && <span> — {etapa.descricao}</span>}
                              </li>
                            ))}
                          </ol>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Como ler</div>
                          <div className="mt-0.5 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                              <span className="inline-block h-3 w-3 rounded-full border border-primary bg-primary" aria-hidden />
                              <span>cheia = etapa cumprida</span><span aria-hidden>·</span>
                              <span className="inline-block h-3 w-3 rounded-full border border-warning bg-warning" aria-hidden />
                              <span>âmbar = NF de retorno sugerida, aguardando confirmação</span><span aria-hidden>·</span>
                              <span className="inline-block h-3 w-3 rounded-full border border-border bg-muted" aria-hidden />
                              <span>vazia = pendente.</span>
                            </div>
                            <div>Retorno parcial é normal. A devolução encerra sozinha quando todas as obrigatórias fecham; o que falta aparece em 'Para encerrar' no detalhe.</div>
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">De onde vem</div>
                          <div className="mt-0.5">Recebida é declarada pelo operador. As demais são derivadas do sistema: rastreio, estoque, NF capturada do Bling e reembolso da loja.</div>
                        </div>
                      </div>
                    </InfoMetrica>
                  </span>
                </TableHead>
                <TableHead className="w-[90px] text-right">Pendente</TableHead>
                <TableHead className="w-[130px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {funilQ.isLoading || finalidadeQ.isLoading ? (
                <TableRow><TableCell colSpan={9} className="text-center py-12 text-muted-foreground">Carregando…</TableCell></TableRow>
              ) : filtrados.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-12 text-muted-foreground"><PackageCheck className="h-5 w-5 mx-auto mb-2 opacity-60" />Nenhuma devolução encontrada.</TableCell></TableRow>
              ) : paginaItens.map((d) => {
                const aberto = expandido === d.id;
                const dias = d.dias_desde ?? 0;
                const p = pendMap.get(d.id);
                return (
                  
                    <TableRow key={d.id} data-foco-id={d.id} tabIndex={0} aria-label={`Abrir devolução ${d.numero ?? ""}`} aria-expanded={aberto}
                      className={cn("cursor-pointer", aberto && "bg-primary/10 hover:bg-primary/10")}
                      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setExpandido(d.id); } }}
                      onClick={() => setExpandido(d.id)}>
                      <TableCell>{aberto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</TableCell>
                      <TableCell>
                        <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
                          <span className="font-medium">{d.numero ?? "—"}</span><IconeGarantia caso={garantiaPorDevolucao.get(d.id)} />
                          {d.canal === "b2c" && <Badge variant="outline" className="font-normal">B2C</Badge>}
                          {d.canal === "site_sp" && <Badge variant="outline" className="font-normal">Site SP</Badge>}
                          <SeloProcessoTarefa tarefas={procPorCaso.get(`devolucao:${d.id}`) ?? []} />
                          {d.canal === "b2c" && <IconeDivergenciaLoja devolucaoId={d.id} />}
                          <SeloReenvio r={reenviosQ.data?.get(d.id)} />
                        </div>
                        <div className="text-xs text-muted-foreground">Pedido {d.pedido_ref ?? "—"}{d.canal === "b2c" && blingNumerosQ.data?.get(d.id) && <span> · Bling nº {blingNumerosQ.data.get(d.id)}</span>}</div>
                      </TableCell>
                      <TableCell className="text-sm max-w-[220px] truncate">{d.cliente ?? "—"}</TableCell>
                      <TableCell className="text-sm max-w-[180px] truncate">{d.motivo_exibicao ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-sm">
                        <span title={fmtDataHora(d.criado_em)}>{fmtDataCurta(d.criado_em)}</span>
                        {d.recebido_em && (
                          <div className="text-[11px] text-muted-foreground whitespace-nowrap" title={fmtDataHora(d.recebido_em)}>
                            receb. {fmtDiaMes(d.recebido_em)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant="outline" className={cn("font-normal tabular-nums whitespace-nowrap",
                          dias > 30 ? "bg-destructive/10 text-destructive border-destructive/20"
                            : dias > 10 ? "bg-warning/10 text-warning border-warning/20"
                              : "bg-success/10 text-success border-success/20")}>
                          {formatNum(d.dias_desde)} d
                        </Badge>
                      </TableCell>
                      <TableCell><FunilSteps d={d} etapas={etapas} /></TableCell>
                      <TableCell className="text-right tabular-nums font-medium">{formatNum(d.qtd_pendente)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {!d.e3_recebida && ehAberta(d) ? (
                          <Button size="sm" className="gap-2" onClick={() => setReceber(d)}><PackageCheck className="h-4 w-4" />Receber</Button>
                        ) : d.e3_recebida && !d.e4_conferida ? (
                          <Button size="sm" className="gap-2" disabled={!p}
                            title={p ? undefined : "Sem itens pendentes de conferência para esta devolução"}
                            onClick={() => setConferirId(d.id)}><Undo2 className="h-4 w-4" />Conferir</Button>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => setExpandido(aberto ? null : d.id)}>Detalhes</Button>
                        )}
                      </TableCell>
                    </TableRow>
                  
                );
              })}
            </TableBody>
          </Table>
        </div>

        <RodapePaginacao total={filtrados.length} pagina={paginaAtual} tamanhoPagina={tamanhoPagina}
          chavePreferencia={CHAVE_PAGINA_DEVOLUCAO} onPagina={setPagina} onTamanhoPagina={(n) => setTamanhoPagina(n as PageSizeOption)} />
        <NfsARegularizar />
          </TabsContent>

          <TabsContent value="correcoes" className="mt-4">
            <CorrecoesNfLista ehFinal={ehFinalStatus} nfResolvida={(id) => nfResolvidaMap.get(id) ?? false}
              filtro={nav.cor === "concluidas" ? "concluidas" : "abertas"} setFiltro={(v) => setNav({ cor: v })}
              onMudou={invalidar} />
          </TabsContent>
          <TabsContent value="reembolso" className="mt-4">
            <CancelamentoReembolsoPainel />
          </TabsContent>
          <TabsContent value="nf-retorno" className="mt-4">
            <ConteudoAba slug="tela.fin_devolucao">
              {nfRetornoQ.isError && <Alert variant="destructive" className="mb-4"><AlertDescription>{formatError(nfRetornoQ.error)}</AlertDescription></Alert>}
              <NfRetornoTab />
            </ConteudoAba>
          </TabsContent>
          <TabsContent value="garantias" className="mt-4">
            <ConteudoAba slug="tela.devolucoes_garantias"><GarantiasAba /></ConteudoAba>
          </TabsContent>
          <TabsContent value="reembolsos-loja" className="mt-4">
            <ReembolsosLojaTab />
          </TabsContent>
        </Tabs>
      </div>
      <Sheet open={!!expandido} onOpenChange={(open) => { if (!open) setExpandido(null); }}>
        <SheetContent side="right" className="superficie-tabelas flex w-full flex-col gap-0 overflow-hidden p-0 sm:w-[66vw] sm:min-w-[min(42rem,100vw)] sm:max-w-[66vw]"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const id = linhaAbertaRef.current;
            if (!id) return;
            const linha = document.querySelector<HTMLElement>(`[data-foco-id="${CSS.escape(id)}"]`);
            linha?.focus({ preventScroll: true });
          }}>
          {detalhe ? renderDetalhe(detalhe) : <>
            <SheetHeader className="p-6"><SheetTitle>Devolução</SheetTitle><SheetDescription>Detalhe da devolução</SheetDescription></SheetHeader>
            <p className="px-6 text-sm text-muted-foreground">{funilQ.isLoading ? "Carregando…" : funilQ.isError ? formatError(funilQ.error) : "Devolução não encontrada."}</p>
          </>}
        </SheetContent>
      </Sheet>
      </TooltipProvider>

      <ConferirRetornoDialog open={!!conferir} onOpenChange={(v) => { if (!v) { setConferirId(null); void invalidar(); } }} devolucao={conferir} />
      <EditarDeclaracaoDialog devolucao={editarDecl ? { id: editarDecl.d.id, numero: editarDecl.d.numero } : null}
        preenchido={editarDecl?.preenchido ?? null} onFechar={() => setEditarDecl(null)} />
      <ReceberDialog d={receber} onFechar={() => setReceber(null)} onOk={invalidar} />
      <ReversaDialog d={reversa} blingNumero={reversa ? blingNumerosQ.data?.get(reversa.id) : null} onFechar={() => setReversa(null)} onOk={invalidar} />
      <DecidirDesfechoDialog alvo={decidir} onFechar={() => setDecidir(null)} onOk={invalidar} />
      <EstornarDialog d={estornar} onFechar={() => setEstornar(null)} onOk={invalidar} />
      <VincularTransferenciaDialog d={vincular} onFechar={() => setVincular(null)} onOk={invalidar} />
    </PageShell>
  );
}

type DlgProps = { d: Funil | null; onFechar: () => void; onOk: () => Promise<void> };

function useAcao(onOk: () => Promise<void>, onFechar: () => void) {
  const [rodando, setRodando] = useState(false);
  const run = async (nome: string, args: Record<string, unknown>, msg: string) => {
    setRodando(true);
    try {
      await rpc(nome, args);
      toast.success(msg);
      await onOk();
      onFechar();
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setRodando(false);
    }
  };
  return { rodando, run };
}

function DecidirDesfechoDialog({ alvo, onFechar, onOk }: { alvo: { d: Funil; desfecho: string } | null; onFechar: () => void; onOk: () => Promise<void> }) {
  const [motivo, setMotivo] = useState("");
  const { rodando, run } = useAcao(onOk, onFechar);
  const [tituloId, setTituloId] = useState("");
  const [novaData, setNovaData] = useState("");
  useEffect(() => { if (alvo) { setMotivo(""); setTituloId(""); setNovaData(""); } }, [alvo]);
  const abater = alvo?.desfecho === "abater_divida";
  const titulosQ = useQuery({
    queryKey: ["devolucao", "parcelas-abater", alvo?.d.id],
    enabled: !!alvo && abater,
    queryFn: async () => {
      const { data: dev, error: e1 } = await supabase.from("devolucao").select("pedido_id").eq("id", alvo!.d.id).single();
      if (e1) throw new Error(e1.message);
      if (!dev?.pedido_id) throw new Error("Devolução sem pedido vinculado.");
      const { data, error } = await supabase.from("titulo_a_receber")
        .select("id,numero_titulo,data_vencimento_atual,valor_atual,valor_bruto,boleto_status,status")
        .eq("pedido_id", dev.pedido_id)
        .not("status", "in", "(pago,cancelado,cancelado_recuperacao,devolvido,baixado_por_perda)")
        .order("data_vencimento_atual");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
  const tituloSel = (titulosQ.data ?? []).find((t) => t.id === tituloId);
  const hoje = new Date().toISOString().slice(0, 10);
  const vencida = !!tituloSel?.data_vencimento_atual && tituloSel.data_vencimento_atual <= hoje
    && ["registrado", "vencido", "rejeitado"].includes(tituloSel.boleto_status ?? "");
  const fmtData = (d: string | null) => d ? d.split("-").reverse().join("/") : "—";
  const rotulo = alvo ? DESFECHO_ROTULO[alvo.desfecho] ?? alvo.desfecho : "";
  return (
    <Dialog open={!!alvo} onOpenChange={(o) => { if (!o && !rodando) onFechar(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{rotulo} — {alvo?.d.numero ?? ""}</DialogTitle><DialogDescription>Registra a decisão comercial desta devolução.</DialogDescription></DialogHeader>
        {abater && (
          <div className="space-y-2">
            <p className="text-sm">Valor a abater: <strong>{formatBRL(Number(alvo?.d.valor_credito ?? 0))}</strong></p>
            <Label>Parcela</Label>
            {titulosQ.isLoading ? <p className="text-sm text-muted-foreground">Carregando parcelas…</p>
              : titulosQ.isError ? <p className="text-sm text-destructive">{(titulosQ.error as Error).message}</p>
              : !(titulosQ.data ?? []).length ? <p className="text-sm text-destructive">Nenhuma parcela em aberto neste pedido.</p>
              : (
                <Select value={tituloId} onValueChange={setTituloId}>
                  <SelectTrigger><SelectValue placeholder="Escolha a parcela" /></SelectTrigger>
                  <SelectContent>
                    {(titulosQ.data ?? []).map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.numero_titulo ?? "—"} · venc. {fmtData(t.data_vencimento_atual)} · {formatBRL(Number(t.valor_atual ?? t.valor_bruto ?? 0))} · boleto {t.boleto_status ?? "sem boleto"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            {vencida && (
              <div className="space-y-1">
                <Label>Nova data de vencimento</Label>
                <Input type="date" value={novaData} onChange={(e) => setNovaData(e.target.value)} />
                <p className="text-xs text-muted-foreground">O vencimento desta parcela já passou — o boleto reemitido precisa de data futura.</p>
              </div>
            )}
          </div>
        )}
        <div className="space-y-1"><Label>Motivo (opcional)</Label><Textarea rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar} disabled={rodando}>Cancelar</Button>
          <Button disabled={rodando || (abater && (!tituloId || (vencida && !novaData)))} onClick={() => alvo && run("decidir_desfecho_devolucao",
            { p_devolucao_id: alvo.d.id, p_desfecho: alvo.desfecho, p_motivo: motivo.trim() || null,
              ...(abater ? { p_titulo_abater: tituloId, p_nova_data: vencida ? novaData : null } : {}) },
            `Devolução ${alvo.d.numero ?? ""}: ${rotulo}`)}>
            {rodando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceberDialog({ d, onFechar, onOk }: DlgProps) {
  const [centro, setCentro] = useState("XPM-SC");
  const [obs, setObs] = useState("");
  const { rodando, run } = useAcao(onOk, onFechar);
  useEffect(() => { if (d) { setCentro("XPM-SC"); setObs(""); } }, [d]);
  return (
    <Dialog open={!!d} onOpenChange={(o) => { if (!o && !rodando) onFechar(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Receber devolução {d?.numero ?? ""}</DialogTitle><DialogDescription>Declara a chegada física no centro.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Centro</Label>
            <Select value={centro} onValueChange={setCentro}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="XPM-SC">XPM-SC</SelectItem><SelectItem value="SITE-SP">SITE-SP</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Observação</Label><Textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar} disabled={rodando}>Cancelar</Button>
          <Button disabled={rodando} onClick={() => d && run("declarar_recebimento_devolucao",
            { p_devolucao_id: d.id, p_centro: centro, p_obs: obs.trim() || null, p_data: new Date().toISOString() },
            `Devolução ${d.numero ?? ""} recebida em ${centro}`)}>
            {rodando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar recebimento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReversaDialog({ d, blingNumero, onFechar, onOk }: DlgProps & { blingNumero: string | null | undefined }) {
  const [rastreio, setRastreio] = useState("");
  const [origem, setOrigem] = useState("correios");
  const [obs, setObs] = useState("");
  const { rodando, run } = useAcao(onOk, onFechar);
  useEffect(() => { if (d) { setRastreio(""); setOrigem("correios"); setObs(""); } }, [d]);
  return (
    <Dialog open={!!d} onOpenChange={(o) => { if (!o && !rodando) onFechar(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Etiqueta reversa — {d?.numero ?? ""}</DialogTitle><DialogDescription>Registre o rastreio da logística reversa.</DialogDescription></DialogHeader>
        <PedidoBlingNumero numero={blingNumero} />
        <div className="space-y-3">
          <div className="space-y-1"><Label>Rastreio *</Label><Input value={rastreio} onChange={(e) => setRastreio(e.target.value)} /></div>
          <div className="space-y-1"><Label>Origem</Label>
            <Select value={origem} onValueChange={setOrigem}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="bling">Bling</SelectItem>
                <SelectItem value="correios">Correios</SelectItem>
                <SelectItem value="cliente_postou">Cliente postou</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Observação</Label><Textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar} disabled={rodando}>Cancelar</Button>
          <Button disabled={rodando || !rastreio.trim()} onClick={() => d && run("registrar_reversa_devolucao",
            { p_devolucao_id: d.id, p_rastreio: rastreio.trim(), p_origem: origem, p_obs: obs.trim() || null },
            `Etiqueta reversa registrada em ${d.numero ?? ""}`)}>
            {rodando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Registrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EstornarDialog({ d, onFechar, onOk }: DlgProps) {
  const [motivo, setMotivo] = useState("");
  const { rodando, run } = useAcao(onOk, onFechar);
  useEffect(() => { if (d) setMotivo(""); }, [d]);
  return (
    <Dialog open={!!d} onOpenChange={(o) => { if (!o && !rodando) onFechar(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Estornar recebimento — {d?.numero ?? ""}</DialogTitle><DialogDescription>Desfaz a declaração de chegada física.</DialogDescription></DialogHeader>
        <div className="space-y-1"><Label>Motivo *</Label><Textarea rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar} disabled={rodando}>Cancelar</Button>
          <Button variant="destructive" disabled={rodando || !motivo.trim()} onClick={() => d && run("estornar_recebimento_devolucao",
            { p_devolucao_id: d.id, p_motivo: motivo.trim() }, `Recebimento de ${d.numero ?? ""} estornado`)}>
            {rodando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Estornar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Trs = { id: string; id_externo: string | null; data_pedido: string | null; qtd_total_pecas: number | null; estagio: string | null };

function VincularTransferenciaDialog({ d, onFechar, onOk }: DlgProps) {
  const { rodando, run } = useAcao(onOk, onFechar);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { setSel(null); }, [d?.id]);
  const trsQ = useQuery({
    queryKey: ["vw_devolucao_funil", "trs-candidatas", d?.destino_retorno],
    enabled: !!d?.destino_retorno,
    queryFn: async () => {
      const desde = new Date(Date.now() - 90 * 86400000).toISOString();
      const { data, error } = await sb.from("v_transferencias_internas")
        .select("id, id_externo, data_pedido, qtd_total_pecas, estagio")
        .eq("destino_centro_id", d!.destino_retorno).is("cancelado_em", null)
        .gte("data_pedido", desde).order("data_pedido", { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as Trs[];
    },
  });
  const lista = trsQ.data ?? [];
  return (
    <Dialog open={!!d} onOpenChange={(v) => { if (!v) onFechar(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Vincular transferência · {d?.numero}</DialogTitle>
          <DialogDescription>Transferências para o centro do recebimento, últimos 90 dias.</DialogDescription>
        </DialogHeader>
        {!d?.destino_retorno ? (
          <Alert><AlertDescription>Devolução sem centro de recebimento definido.</AlertDescription></Alert>
        ) : trsQ.isLoading ? (
          <div className="py-8 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div>
        ) : trsQ.error ? (
          <Alert variant="destructive"><AlertDescription>{formatError(trsQ.error)}</AlertDescription></Alert>
        ) : lista.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma transferência para este centro. Crie a TRS SC→SP no módulo de Transferências.</p>
        ) : (
          <div className="max-h-[50vh] overflow-auto rounded-md border">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Transferência</TableHead><TableHead>Data</TableHead>
                <TableHead className="text-right">Peças</TableHead><TableHead>Estágio</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {lista.map((t) => (
                  <TableRow key={t.id} className={cn("cursor-pointer", sel === t.id && "bg-primary/10 hover:bg-primary/10")} onClick={() => setSel(t.id)}>
                    <TableCell className="font-mono text-xs">{t.id_externo ?? "—"}</TableCell>
                    <TableCell>{fmtDataHora(t.data_pedido)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNum(t.qtd_total_pecas)}</TableCell>
                    <TableCell>{t.estagio ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!sel || rodando}
            onClick={() => d && sel && void run("vincular_transferencia_devolucao", { p_devolucao_id: d.id, p_transferencia_pedido_id: sel }, "Transferência vinculada.")}>
            {rodando && <Loader2 className="h-4 w-4 animate-spin" />}Confirmar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type NfRegularizar = {
  nf_id: string; pedido: string | null; numero: string | null; serie: string | null; data_emissao: string | null;
  valor_nota: number | null; cancelado_em: string | null; fonte_cancelamento: string | null; refunded_amount: number | null;
  horas_desde_emissao: number | null; chave_acesso: string | null; pdf_url: string | null;
  devolucao_id: string | null; devolucao_numero: string | null; devolucao_fiscal_acao: "cancelar_nf" | "nf_devolucao" | null;
  nf_entrada_status: "gerando" | "rascunho" | "autorizada" | "erro" | null; nf_entrada_numero: string | null; nf_entrada_erro: string | null;
};
const ORIGEM_CANCEL: Record<string, string> = { pedido_sncf: "SNCF", sncf: "SNCF", shopify: "Shopify" };

/** NF autorizada em pedido já cancelado: precisa de cancelamento (≤24h) ou nota de entrada no Bling. */
function NfsARegularizar() {
  const qc = useQueryClient();
  const [alvo, setAlvo] = useState<NfRegularizar | null>(null);
  const [motivoReg, setMotivoReg] = useState("NF não expedida em pedido cancelado");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const invalidarReg = () => Promise.all([
    qc.invalidateQueries({ queryKey: ["vw_nf_em_pedido_cancelado"] }),
    qc.invalidateQueries({ queryKey: ["vw_devolucao_funil"] }),
    qc.invalidateQueries({ queryKey: ["devolucoes"] }),
    qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0] ?? "").startsWith("devolucao") }),
  ]);
  async function edge(n: NfRegularizar, devId: string, acao: "gerar" | "verificar", numero?: string | null) {
    setOcupado(n.nf_id);
    try {
      const d = await chamarRascunhoNfDevolucao(devId, acao);
      const fixo = { duration: Infinity, closeButton: true } as const;
      if (acao === "gerar") toast.success(`${numero ?? n.devolucao_numero ?? "Devolução"}: rascunho da NF de entrada gerado no Bling`);
      else if (d.cancelada) toast.warning("NF cancelada/excluída no Bling — gere de novo", fixo);
      else if (d.autorizada) toast.success(`NF de entrada ${d.numero ?? "?"} autorizada`, fixo);
      else toast.info(`Ainda não autorizada no Bling (situação ${d.situacao ?? "?"})`, fixo);
    } catch (e) { toast.error(formatError(e), { duration: Infinity, closeButton: true }); }
    finally { setOcupado(null); await invalidarReg(); }
  }
  async function confirmarAbrir() {
    const n = alvo!;
    setOcupado(n.nf_id);
    try {
      const { data, error } = await sb.rpc("abrir_devolucao_nf_nao_expedida", { p_nf_id: n.nf_id, p_motivo: motivoReg.trim() });
      if (error) throw error;
      if (data?.ok === false) throw new Error(data.erro ?? "Abertura recusada");
      toast.success(`${data.devolucao_numero} aberta`);
      setAlvo(null);
      if (data.fiscal_acao === "cancelar_nf") {
        toast.warning("NF com menos de 24h: cancele a NF no Bling", { duration: 15000 });
      } else if (data.gerar_nf_no_bling === true) {
        await edge(n, data.devolucao_id, "gerar", data.devolucao_numero);
        return;
      }
    } catch (e) { toast.error(formatError(e), { duration: 15000 }); }
    setOcupado(null); await invalidarReg();
  }
  const q = useQuery({
    queryKey: ["vw_nf_em_pedido_cancelado", "a-regularizar"],
    queryFn: async () => {
      const { data, error } = await sb.from("vw_nf_em_pedido_cancelado")
        .select("nf_id, pedido, numero, serie, data_emissao, valor_nota, cancelado_em, fonte_cancelamento, refunded_amount, horas_desde_emissao, chave_acesso, pdf_url, devolucao_id, devolucao_numero, devolucao_fiscal_acao, nf_entrada_status, nf_entrada_numero, nf_entrada_erro")
        .eq("regularizada", false).order("data_emissao", { ascending: true });
      if (error) throw error;
      return (data ?? []) as NfRegularizar[];
    },
  });
  const lista = q.data ?? [];
  const copiar = async (t: string) => {
    try { await navigator.clipboard.writeText(t); toast.success("Chave copiada"); }
    catch (e) { toast.error(`Não foi possível copiar: ${formatError(e)}`); }
  };
  return (
    <section className="mt-6 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-medium">NFs a regularizar</h2>
        <Badge variant="secondary" className="font-normal tabular-nums">{q.isLoading ? "…" : lista.length}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">NF autorizada em pedido cancelado sem saída do CD. O SNCF abre a devolução sem retorno físico e gera a NF de entrada no Bling; a Eva só autoriza o rascunho.</p>
      <div className="overflow-auto rounded-lg border bg-card shadow-sm">
        <Table>
          <TableHeader><TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead>Pedido</TableHead><TableHead>NF</TableHead><TableHead>Emissão</TableHead>
            <TableHead className="text-right">Valor</TableHead><TableHead>Cancelado em</TableHead><TableHead>Origem</TableHead>
            <TableHead className="text-right">Estorno</TableHead><TableHead>Situação</TableHead><TableHead />
          </TableRow></TableHeader>
          <TableBody>
            {q.isLoading ? (
              <TableRow><TableCell colSpan={9} className="py-6 text-center text-muted-foreground"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></TableCell></TableRow>
            ) : q.error ? (
              <TableRow><TableCell colSpan={9}><Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert></TableCell></TableRow>
            ) : lista.length === 0 ? (
              <TableRow><TableCell colSpan={9} className="py-6 text-center text-sm text-muted-foreground">Nenhuma NF a regularizar.</TableCell></TableRow>
            ) : lista.map((n) => {
              const spin = ocupado === n.nf_id ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null;
              return (
                <TableRow key={n.nf_id} className="hover:bg-muted/40 [&>td]:whitespace-nowrap">
                  <TableCell className="font-mono text-xs">{n.pedido ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{n.numero ?? "—"}{n.serie ? `/${n.serie}` : ""}</TableCell>
                  <TableCell>{fmtDataHora(n.data_emissao)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatBRL(n.valor_nota)}</TableCell>
                  <TableCell>{fmtDataHora(n.cancelado_em)}</TableCell>
                  <TableCell>{n.fonte_cancelamento ? (ORIGEM_CANCEL[n.fonte_cancelamento] ?? n.fonte_cancelamento) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{n.refunded_amount ? formatBRL(n.refunded_amount) : "—"}</TableCell>
                  <TableCell>
                    {!n.devolucao_id ? (
                      <Button size="sm" variant="outline" disabled={!!ocupado} onClick={() => { setMotivoReg("NF não expedida em pedido cancelado"); setAlvo(n); }}>{spin}Gerar NF de entrada</Button>
                    ) : n.devolucao_fiscal_acao === "cancelar_nf" ? (
                      <Badge variant="outline" className="border-destructive/40 bg-destructive/10 text-destructive">Cancelar NF no Bling (≤24h)</Badge>
                    ) : n.nf_entrada_status === "gerando" ? (
                      <Badge variant="outline" className="border-info/40 bg-info/10 text-foreground">Gerando…</Badge>
                    ) : n.nf_entrada_status === "rascunho" ? (
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">Rascunho no Bling — autorizar</Badge>
                        <Button size="sm" variant="outline" disabled={!!ocupado} onClick={() => void edge(n, n.devolucao_id!, "verificar")}>{spin}Verificar</Button>
                      </div>
                    ) : n.devolucao_fiscal_acao === "nf_devolucao" && (n.nf_entrada_status == null || n.nf_entrada_status === "erro") ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs">{n.devolucao_numero ?? "—"}</span>
                          <Button size="sm" variant="outline" disabled={!!ocupado} onClick={() => void edge(n, n.devolucao_id!, "gerar")}>{spin}Gerar no Bling</Button>
                        </div>
                        {n.nf_entrada_status === "erro" && n.nf_entrada_erro && <p className="max-w-xs whitespace-normal text-xs text-destructive">{n.nf_entrada_erro}</p>}
                      </div>
                    ) : (
                      <span className="font-mono text-xs">{n.devolucao_numero ?? "—"}</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    {n.chave_acesso && (
                      <Tooltip><TooltipTrigger asChild>
                        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Copiar chave de acesso" onClick={() => void copiar(n.chave_acesso!)}><Copy className="h-3.5 w-3.5" /></Button>
                      </TooltipTrigger><TooltipContent>Copiar chave de acesso</TooltipContent></Tooltip>
                    )}
                    {n.pdf_url && (
                      <Tooltip><TooltipTrigger asChild>
                        <Button size="icon" variant="ghost" className="h-7 w-7" asChild><a href={n.pdf_url} target="_blank" rel="noreferrer" aria-label="Abrir PDF da NF"><ExternalLink className="h-3.5 w-3.5" /></a></Button>
                      </TooltipTrigger><TooltipContent>Abrir PDF da NF</TooltipContent></Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Dialog open={!!alvo} onOpenChange={(o) => { if (!o && !ocupado) setAlvo(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Gerar NF de entrada</DialogTitle>
            <DialogDescription>O SNCF abre a devolução sem retorno físico e gera o rascunho da NF de entrada no Bling, referenciando a chave.</DialogDescription>
          </DialogHeader>
          {alvo && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-3 gap-2 rounded-md border bg-muted/40 p-3">
                <div><div className="text-xs text-muted-foreground">Pedido</div><div className="font-mono">{alvo.pedido ?? "—"}</div></div>
                <div><div className="text-xs text-muted-foreground">NF</div><div className="font-mono">{alvo.numero ?? "—"}{alvo.serie ? `/${alvo.serie}` : ""}</div></div>
                <div><div className="text-xs text-muted-foreground">Valor</div><div className="tabular-nums">{formatBRL(alvo.valor_nota)}</div></div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="motivo-reg">Motivo *</Label>
                <Textarea id="motivo-reg" rows={2} value={motivoReg} onChange={(e) => setMotivoReg(e.target.value)} />
                {motivoReg.trim().length < 5 && <p className="text-xs text-destructive">Mínimo de 5 caracteres.</p>}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={!!ocupado} onClick={() => setAlvo(null)}>Cancelar</Button>
            <Button disabled={!!ocupado || motivoReg.trim().length < 5} onClick={() => void confirmarAbrir()}>
              {ocupado ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
