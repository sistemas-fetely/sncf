import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useEstadoTela } from "@/lib/navegacao/useEstadoTela";
import { useFocoAoVoltar } from "@/lib/navegacao/useFocoAoVoltar";
import { useRestaurarScroll } from "@/lib/navegacao/useRestaurarScroll";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useIrmaosExpedicao } from "@/hooks/pedidos/useIrmaosExpedicao";
import { useInstrucoesLista } from "@/hooks/pedidos/useInstrucaoExpedicao";
import { IconeObservacaoVD } from "@/components/venda-direta/ObservacoesPedidoVD";
import { SeloMesmaCliente } from "@/components/pedidos/SeloMesmaCliente";
import { AlertTriangle, Ban, Copy, ExternalLink, Loader2, MapPin, RotateCcw } from "lucide-react";
import { CorrigirEnderecoXpmDialog } from "@/components/vendas/CorrigirEnderecoXpmDialog";
import { DeclararCancelamentoDialog } from "@/components/devolucao/DeclararCancelamentoDialog";
import { useNivel } from "@/hooks/useNivel";
import { toast } from "sonner";
import { PageShell } from "@/components/layout/PageShell";
import { CasaPageHeader } from "@/components/casa/CasaPageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Selo, type EstadoSelo } from "@/components/ui/selo";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Checkbox } from "@/components/ui/checkbox";
import { PipelineB2c, type ContagemEstagio } from "@/components/vendas/PipelineB2c";
import {
  BarraLoteCd, CelulaCdEfetivo, ConfirmaCdDivergente, EscolhaCdCelula, ToggleCdB2c, useCoberturaPedidoB2c,
  abreviarCd, nomeCurtoCd, type SugestaoCdB2c,
} from "@/components/vendas/EscolhaCdB2c";
import { CdCoberturaTag } from "@/components/estoque/CdCoberturaTag";
import { cn } from "@/lib/utils";
import { divergeDaSugestao, trocaCdValida } from "@/lib/b2c-cd";
import { BotaoTrocaCd } from "@/components/pedidos/BotaoTrocaCd";
import { ToggleVisaoLista } from "@/components/pedidos/ToggleVisaoLista";
import { ESTAGIOS_HISTORICO, lerVisaoLista, linhaSituacao } from "@/lib/pedidos/listaEnxuta";
import { AvisoPosDescidaTrocaCd } from "@/components/pedidos/TrocaCdAvisos";
import { useTrocaCdEstado } from "@/components/pedidos/useTrocaCdEstado";
import { mensagemResultadoTrocaCd, type ResultadoTrocaCd } from "@/lib/pedidos/trocaCd";
import { useOciosidade } from "@/hooks/useOciosidade";
import { PedidoB2cDrawer } from "@/components/vendas/PedidoB2cDrawer";
import { EncerrarCasoB2c } from "@/components/vendas/EncerrarCasoB2c";
import { ExportarB2cButton } from "@/components/vendas/ExportarB2cButton";
import { DashB2c } from "@/components/vendas/DashB2c";
import { CabecalhoOrdenavel, LINHA_CABECALHO_COLADO, type DirecaoOrdenacao } from "@/components/tabela/CabecalhoOrdenavel";
import { RodapePaginacao, type PageSizeOption } from "@/components/tabela/RodapePaginacao";
import {
  usePedidosB2c, usePedidoAlertaDim, useCentrosB2c, desfazerEscolhaCd, useSincStatusBling,
  useSinalB2c, sinalMudou, reprocessarFilaB2c,
  type PedidoB2cRow, type AlertaDim, type CentroB2c, type SinalB2c,
} from "@/hooks/vendas/useB2c";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useListaPaginada, useDebounceValor, numeroAgregado, gruposAgregado, type ParamsLista, type FiltroLista } from "@/lib/lista/useListaPaginada";
import { formatError } from "@/lib/format-error";
import { invalidarPedido } from "@/lib/pedidos/invalidarPedido";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { fmtDataHora } from "@/lib/data";
import { formatBRL } from "@/lib/format-currency";
import { AbaPermitida, ConteudoAba, usePodeVerAba } from "@/components/AbaGate";

/**
 * Casa do B2C — mesma linguagem da Casa dos Pedidos, regras do canal loja.
 * FONTE-UNICA: contador de aba e card de pipeline leem a MESMA view que a
 * tabela daquela aba mostra. Pagamento já vem resolvido na porta: o funil aqui
 * é faturar, expedir, rastrear e entregar.
 */

// DESMONTE-ABAS-B2C (17/09/2026): Carrinhos e Pós-venda saíram — não davam
// retorno à operação. O dado continua: shopify_checkouts alimenta
// /vendas/shopify/checkouts e devolucao vive em Devoluções Fiscais.
// Link salvo com ?aba=carrinhos cai em fila pela guarda abaixo.
const ABAS = ["fila", "dash"] as const;
type Aba = (typeof ABAS)[number];

type ColunaB2c =
  | "pedido" | "bling" | "data" | "cliente" | "valor"
  | "cd" | "estagio" | "dono" | "proxima_acao" | "financeiro" | "rastreio";

type OrdenacaoB2c = { coluna: ColunaB2c; dir: DirecaoOrdenacao } | null;

const COLUNAS_B2C: ColunaB2c[] = ["pedido", "bling", "data", "cliente", "valor", "cd", "estagio", "dono", "proxima_acao", "financeiro", "rastreio"];
/** URL guarda a ordem como "coluna:dir". */
const ordemParaTexto = (o: OrdenacaoB2c) => (o ? `${o.coluna}:${o.dir}` : "");
const textoParaOrdem = (t: string): OrdenacaoB2c => {
  const [c, d] = t.split(":");
  return COLUNAS_B2C.includes(c as ColunaB2c) && (d === "asc" || d === "desc")
    ? { coluna: c as ColunaB2c, dir: d }
    : null;
};

/** Primeiro clique: data e dinheiro descem (recente/maior primeiro), texto sobe. */
const DIR_INICIAL_B2C: Record<ColunaB2c, DirecaoOrdenacao> = {
  pedido: "desc", bling: "desc", data: "desc", cliente: "asc", cd: "asc", valor: "desc",
  estagio: "asc", dono: "asc", proxima_acao: "asc", financeiro: "desc", rastreio: "asc",
};

/** CasaHeader = 4rem. Mesmo numero que ancora o `top-16` do bloco do funil. */
const ALTURA_CASA_HEADER = 64;

/** Preferencia de tamanho de pagina desta fila (a Casa dos Pedidos tem a sua). */
const CHAVE_PAGINA_B2C = "fetely:vendas:shopify:fila:page-size";

function txt(v: string | null | undefined): string {
  return v && String(v).trim() !== "" ? String(v) : "—";
}

function diasTexto(d: number | null): string {
  if (d == null) return "—";
  return `há ${d} d`;
}

// BADGE-LÊ-A-MESMA-FONTE-DA-TELA: o estado da descida ao Bling vem da PRÓPRIA
// view da tela (colunas fila_*). Sem query paralela à tabela da fila.
const STATUS_FILA_SEM_ALERTA = new Set([
  "aguardando_destino", "enviado", "pendente", "processando", "pausado",
]);

/** Fila em dia não é problema: alerta só com erro na descida ou sem linha na fila. */
function alertaSuprimidoPorFila(p: PedidoB2cRow): boolean {
  if (!p.fila_status) return false;
  return STATUS_FILA_SEM_ALERTA.has(p.fila_status);
}

// RASTREIO-NA-LINHA (22/09/2026): o estado do objeto vem da view
// (rastreio_estado) e é mostrado como Selo abaixo do código de rastreio.
// Só estes seis valores existem — não inventar.
const SELO_RASTREIO_ESTADO: Record<string, { estado: EstadoSelo; rotulo: string }> = {
  entregue: { estado: "success", rotulo: "Entregue" },
  em_transito: { estado: "info", rotulo: "Em trânsito" },
  postado_coletado: { estado: "info", rotulo: "Postado" },
  etiqueta: { estado: "muted", rotulo: "Etiqueta emitida" },
  devolucao: { estado: "destructive", rotulo: "Em devolução" },
  excecao: { estado: "warning", rotulo: "Ocorrência" },
};

const TOOLTIP_ETIQUETA_SEM_MOVIMENTO =
  "A etiqueta saiu, mas a transportadora ainda não registrou nenhum evento — a caixa pode não ter sido postada.";

/** Selo de rastreio da linha: estado do objeto, ou o aviso de etiqueta sem
 *  movimento. Sem estado e sem etiqueta → nada. */
function seloRastreio(p: PedidoB2cRow): { estado: EstadoSelo; rotulo: string; tooltip?: string } | null {
  if (p.rastreio_estado) {
    const m = SELO_RASTREIO_ESTADO[p.rastreio_estado];
    return m ?? { estado: "muted", rotulo: p.rastreio_estado };
  }
  if (p.etiqueta_gerada_em) {
    return {
      estado: "muted",
      rotulo: "Etiqueta gerada · sem movimento",
      tooltip: TOOLTIP_ETIQUETA_SEM_MOVIMENTO,
    };
  }
  return null;
}

// SELO-DE-ESTAGIO-DIZ-A-FONTE (22/09/2026): estagio_fonte explica de onde o
// estágio veio. Valor fora do mapa ou nulo → o Selo fica sozinho, sem tooltip.
const TOOLTIP_ESTAGIO_FONTE: Record<string, string> = {
  registro: "Estágio vindo do registro do pedido (XPM, Mesa SP ou rastreio)",
  rastreio: "Estágio vindo do rastreio da transportadora — este pedido não existe no SNCF",
  loja: "Cancelado na loja",
  administrativo: "Ainda sem fase física: estágio vindo da NF ou do pagamento",
};

/** HH:mm em America/Sao_Paulo para o rodapé de sincronização. */
const fmtHoraSp = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

/** Rodapé discreto da aba Fila: último e próximo sinc do cron de descida.
 *  Silencioso de propósito: RPC falhou ou voltou vazia → não renderiza nada
 *  (decisão da frente — não é erro do operador). */
function SincBlingRodape() {
  const { data } = useSincStatusBling();
  if (!data?.ultimo_em) return null;
  const falhou = data.ultimo_status !== "succeeded";
  return (
    <span className="text-xs text-muted-foreground">
      Bling · último sinc{" "}
      <span className={falhou ? "text-destructive" : undefined}>
        {fmtHoraSp.format(new Date(data.ultimo_em))}
      </span>
      {data.proximo_em && <> · próximo {fmtHoraSp.format(new Date(data.proximo_em))}</>}
    </span>
  );
}

/** SENTINELA-B2C · 22/09/2026 — carimbo de frescor da própria lista.
 *  A lista pesada (view de ~2,9s) não recarrega sozinha; sem carimbo o
 *  operador não sabe de quando é o dado. Reconta a cada 15s. */
function FrescorFila({ dataUpdatedAt }: { dataUpdatedAt: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 15 * 1000);
    return () => clearInterval(id);
  }, []);
  if (!dataUpdatedAt) return null;
  const segundos = Math.max(0, Math.floor((Date.now() - dataUpdatedAt) / 1000));
  const texto = segundos < 60 ? `há ${segundos}s` : `há ${Math.floor(segundos / 60)} min`;
  return <span className="text-xs text-muted-foreground">fila · atualizada {texto}</span>;
}

/** Próxima ação exibida — reflete o estado real da descida ao Bling.
 *  FILA-PERDE-A-PALAVRA-DEPOIS-DA-NF (22/09/2026): a fila do Bling só tem
 *  autoridade sobre a próxima ação enquanto o pedido ainda NÃO foi faturado.
 *  Emitida a NF, quem manda é a view — antes, o texto da fila sobrescrevia
 *  a view sempre ("entregue" virava "No Bling — aguardando faturamento"). */
function proximaAcaoExibida(p: PedidoB2cRow): string | null {
  // A view já priorizou o alerta: avisos críticos (ex.: "NF autorizada e o
  // pedido nao avancou: ver o erro de automacao") nunca podem ser substituídos
  // por texto da fila.
  if (p.alerta) return p.proxima_acao;
  if (p.tem_nf) return p.proxima_acao;
  switch (p.fila_status) {
    case "aguardando_destino":
      return "Escolha o CD para liberar a descida";
    case "enviado":
      return "No Bling — aguardando faturamento";
    case "pendente":
      // Próxima ação com autor: o humano escolheu o CD; a descida é consequência.
      if (p.cd_escolhido_codigo) {
        return `${abreviarCd(p.cd_escolhido_codigo, p.cd_escolhido_nome)} escolhido · descendo ao Bling`;
      }
      return "Desce automático em até 10 min";
    case "processando":
      return "Desce automático em até 10 min";
    case "erro":
      return p.fila_ultimo_erro?.trim() || "Erro na descida ao Bling";
    case "pausado":
      return "Pausado (ver fila)";
    default:
      return p.proxima_acao;
  }
}

function truncarErro(texto: string, max = 80): string {
  const t = texto.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

// DEVOLVER-PARA-A-FILA (22/09/2026): o cron da descida só olha `pendente`, então
// pedido em erro fica parado para sempre. Só `erro` volta: `pausado` é quarentena
// manual ("nunca processar" — vovôs, duplicatas no Bling, legado) e devolver
// duplicaria o pedido no Bling. A RPC já recusa pausado; a tela não pode oferecer.
const ESTADOS_REPROCESSAVEIS = new Set(["erro"]);
const podeReprocessar = (p: PedidoB2cRow): boolean =>
  ESTADOS_REPROCESSAVEIS.has(p.fila_status ?? "") && !!p.fila_id;
const AVISO_CRON_FILA = "A descida ao Bling roda a cada 10 minutos: depois de devolver, o pedido entra na próxima janela.";

export default function ShopifyB2c() {
  const [searchParams, setSearchParams] = useSearchParams();
  const abaParam = searchParams.get("aba");
  const estagioParam = searchParams.get("estagio");

  // Guarda nominal por aba.
  const permFila = usePodeVerAba("tela.b2c");
  const permDash = usePodeVerAba("tela.dash_b2c");

  // Guarda de escrita: devolver pedido à fila é ação nomeada. Enquanto carrega,
  // o botão nasce desabilitado — default seguro. Nunca some, só trava com dica.
  const { permitido: podeDevolverFila, carregando: carregandoPermFila } =
    usePermissaoAcaoOuSuperAdmin("acao.reprocessar_fila_b2c");
  const dicaDevolverFila = carregandoPermFila
    ? "Verificando permissão…"
    : podeDevolverFila
      ? "Devolver para a fila do Bling"
      : "Sem permissão para devolver pedidos à fila";


  const permissoes: Record<Aba, { podeVer: boolean; carregando: boolean }> = {
    fila: permFila,
    dash: permDash,
  };

  const carregandoPermissoes = ABAS.some((a) => permissoes[a].carregando);
  const primeiraPermitida = ABAS.find((a) => permissoes[a].podeVer);
  const abaSolicitada: Aba = ABAS.includes(abaParam as Aba)
    ? (abaParam as Aba)
    : "fila";
  const abaEfetiva: Aba | undefined = carregandoPermissoes
    ? abaSolicitada
    : permissoes[abaSolicitada].podeVer
      ? abaSolicitada
      : primeiraPermitida;

  // Redireciona para a primeira aba permitida quando a URL aponta para uma proibida.
  useEffect(() => {
    if (carregandoPermissoes) return;
    if (abaEfetiva && abaEfetiva !== abaSolicitada) {
      const next = new URLSearchParams(searchParams);
      if (abaEfetiva === "fila") next.delete("aba");
      else next.set("aba", abaEfetiva);
      setSearchParams(next);
    }
  }, [carregandoPermissoes, abaEfetiva, abaSolicitada, searchParams, setSearchParams]);


  // TELA-LEMBRA-ONDE-EU-ESTAVA: filtros, ordem e página vivem na URL.
  const [estadoTela, setEstadoTela] = useEstadoTela(
    { busca: "", uf: "todas", alerta: "todos", cd: "todos", ordem: "", pagina: 1, visao: "andamento" },
    { replaceKeys: ["busca"] },
  );
  const { busca, uf, alerta, cd: cdFiltro, pagina } = estadoTela;
  const setBusca = (v: string) => setEstadoTela({ busca: v });
  const setUf = (v: string) => setEstadoTela({ uf: v });
  const setAlerta = (v: string) => setEstadoTela({ alerta: v });
  const setCdFiltro = (v: string) => setEstadoTela({ cd: v });
  const setPagina = (n: number) => setEstadoTela({ pagina: n });
  const ordenacao = useMemo(() => textoParaOrdem(estadoTela.ordem), [estadoTela.ordem]);
  const navigate = useNavigate();
  const [selecionado, setSelecionado] = useState<PedidoB2cRow | null>(null);
  const [cancelarPedidoId, setCancelarPedidoId] = useState<string | null>(null);
  const { temNivel } = useNivel();
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [gravandoCd, setGravandoCd] = useState(false);
  const [confirmacao, setConfirmacao] = useState<{
    pedidos: PedidoB2cRow[];
    centro: CentroB2c;
    sugeridoNome: string | null;
    avisoSemSaldo: string | null;
  } | null>(null);
  const [trocaCd, setTrocaCd] = useState<PedidoB2cRow | null>(null);
  const coberturaTroca = useCoberturaPedidoB2c(trocaCd?.shopify_id);
  const [novoCd, setNovoCd] = useState("");
  const [motivoTrocaCd, setMotivoTrocaCd] = useState("");
  const [trocandoCd, setTrocandoCd] = useState(false);
  const estadoTrocaCdQ = useTrocaCdEstado(trocaCd?.pedido_id, !!trocaCd);
  const [reprocesso, setReprocesso] = useState<PedidoB2cRow[] | null>(null);
  const [motivoReprocesso, setMotivoReprocesso] = useState("");
  const [reprocessando, setReprocessando] = useState(false);
  const [corrigirEndereco, setCorrigirEndereco] = useState<PedidoB2cRow | null>(null);

  const ordenarPor = (coluna: ColunaB2c) => {
    const atual = ordenacao;
    let prox: OrdenacaoB2c;
    if (!atual || atual.coluna !== coluna) prox = { coluna, dir: DIR_INICIAL_B2C[coluna] };
    else {
      const invertida: DirecaoOrdenacao = atual.dir === "asc" ? "desc" : "asc";
      // Fechou o ciclo: volta a ordem padrao da view (data do pedido, mais recente primeiro).
      prox = invertida === DIR_INICIAL_B2C[coluna] ? null : { coluna, dir: invertida };
    }
    setEstadoTela({ ordem: ordemParaTexto(prox), pagina: 1 });
  };

  // TOPO-COLADO-SE-MEDE: o cabecalho cola logo abaixo do funil, e a altura do
  // funil muda (quebra de linha, card a mais). Mede em runtime, nao chuta.
  const pipelineRef = useRef<HTMLDivElement>(null);
  const [alturaPipeline, setAlturaPipeline] = useState(0);

  useEffect(() => {
    const el = pipelineRef.current;
    if (!el) return;
    const medir = () => setAlturaPipeline(el.offsetHeight);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [abaEfetiva]);

  const [tamanhoPagina, setTamanhoPagina] = useState<PageSizeOption>(50);
  const visao = lerVisaoLista(estadoTela.visao);
  const buscaEfetiva = useDebounceValor(busca);
  const filtrosLista: FiltroLista[] = [];
  // B2C-TELA-ENXUTA: abre em "Em andamento"; Histórico = entregue/encerrado/cancelado. Busca livre e estágio escolhido indexam tudo.
  if (!buscaEfetiva.trim() && !estagioParam) filtrosLista.push(visao === "historico"
    ? { c: "estagio", op: "in", v: [...ESTAGIOS_HISTORICO] }
    : { c: "estagio", op: "nin", v: [...ESTAGIOS_HISTORICO, "aguardando_pagamento"] });
  if (estagioParam) filtrosLista.push({ c: "estagio", op: "eq", v: estagioParam });
  if (uf !== "todas") filtrosLista.push({ c: "shipping_province", op: "eq", v: uf });
  if (alerta !== "todos") filtrosLista.push({ c: "alerta", op: "eq", v: alerta });
  if (cdFiltro !== "todos") filtrosLista.push({ c: "cd_efetivo_codigo", op: "eq", v: cdFiltro });
  const colunaOrdem: Record<ColunaB2c, string> = { pedido: "order_name", bling: "bling_pedido_numero", data: "created_at_shopify", cliente: "cliente", valor: "total", cd: "cd_efetivo_codigo", estagio: "estagio_ordem", dono: "area_responsavel", proxima_acao: "proxima_acao", financeiro: "tem_nf", rastreio: "tracking_number" };
  const listaParams: ParamsLista = { relacao: "vw_gestao_b2c_pedido", busca: buscaEfetiva, filtros: filtrosLista, pagina, tamanho: tamanhoPagina,
    ordem: ordenacao?.coluna === "financeiro"
      ? [{ c: "tem_nf", dir: ordenacao.dir === "asc" ? "desc" : "asc" }, { c: "tem_recebimento", dir: ordenacao.dir === "asc" ? "desc" : "asc" }, { c: "shopify_id", dir: "asc" }]
      : [{ c: ordenacao ? colunaOrdem[ordenacao.coluna] : "data_pedido", dir: ordenacao?.dir ?? "desc" }, { c: "shopify_id", dir: "asc" }],
    facetas: ["estagio"] };
  const { data: resultado, isLoading: listaLoading, isError: listaErro, error: listaError, dataUpdatedAt: pedidosAtualizadoEm } = usePedidosB2c(listaParams);
  const pedidos = resultado?.linhas;
  const resumoQ = useListaPaginada({ relacao: "vw_gestao_b2c_pedido", tamanho: 1,
    filtros: [{ c: "estagio", op: "nin", v: ["cancelado", "aguardando_pagamento"] }], facetas: ["shipping_province", "alerta"],
    agregados: [
      { id: "estagios", fn: "count", por: ["estagio", "estagio_rotulo"] },
      { id: "andamentoN", fn: "count", onde: [{ c: "na_carteira_ativa", op: "eq", v: true }] },
      { id: "andamentoValor", fn: "sum", c: "total", onde: [{ c: "na_carteira_ativa", op: "eq", v: true }] },
      { id: "suprimidos", fn: "count", por: ["estagio"], onde: [{ c: "alerta", op: "not_null" }, { c: "alerta", op: "neq", v: "" }, { c: "fila_status", op: "in", v: ["aguardando_destino", "enviado", "pendente", "processando", "pausado"] }] },
    ] });
  const pipelineQ = useListaPaginada({ relacao: "vw_gestao_b2c_pedido", tamanho: 1,
    filtros: [{ c: "estagio", op: "neq", v: "aguardando_pagamento" }, ...(cdFiltro !== "todos" ? [{ c: "cd_efetivo_codigo", op: "eq" as const, v: cdFiltro }] : [])],
    facetas: ["estagio"], agregados: [
      { id: "valor", fn: "sum", c: "total", por: ["estagio"] },
      { id: "alertas", fn: "count", por: ["estagio"], onde: [{ c: "alerta", op: "not_null" }, { c: "alerta", op: "neq", v: "" }] },
      { id: "suprimidos", fn: "count", por: ["estagio"], onde: [{ c: "alerta", op: "not_null" }, { c: "alerta", op: "neq", v: "" }, { c: "fila_status", op: "in", v: ["aguardando_destino", "enviado", "pendente", "processando", "pausado"] }] },
      { id: "semCd", fn: "count", onde: [{ c: "alerta_sem_cd", op: "eq", v: true }] },
    ] });
  const isLoading = listaLoading || resumoQ.isLoading || pipelineQ.isLoading;
  const isError = listaErro || resumoQ.isError || pipelineQ.isError;
  const error = listaError ?? resumoQ.error ?? pipelineQ.error;
  const {
    data: alertasDim,
    isError: alertasDimErro,
    error: alertasDimErroObj,
  } = usePedidoAlertaDim();

  const setAba = (valor: string) => {
    const next = new URLSearchParams(searchParams);
    if (valor === "fila") next.delete("aba");
    else next.set("aba", valor);
    setSearchParams(next);
  };

  const setEstagio = (estagio: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (estagio) next.set("estagio", estagio);
    else next.delete("estagio");
    setSearchParams(next);
  };

  const lista = useMemo(() => pedidos ?? [], [pedidos]);

  const reducaoAlerta = Object.fromEntries(gruposAgregado(resumoQ.data?.agregados, "suprimidos").map(g => [String(g.estagio ?? ""), Number(g.valor ?? 0)]));
  const ufs = (resumoQ.data?.facetas.shipping_province ?? []).filter(f => f.valor).map(f => String(f.valor)).sort();
  const alertas = (resumoQ.data?.facetas.alerta ?? []).filter(f => f.valor).map(f => String(f.valor)).sort();
  const filaAtiva = { qtd: numeroAgregado(resumoQ.data?.agregados, "andamentoN"), valor: numeroAgregado(resumoQ.data?.agregados, "andamentoValor") };

  const mapaAlerta = useMemo(() => {
    const m = new Map<string, AlertaDim>();
    (alertasDim ?? []).forEach((a) => m.set(a.codigo, a));
    return m;
  }, [alertasDim]);

  function severidadeDoAlerta(codigo: string | null): EstadoSelo {
    if (!codigo) return "muted";
    const a = mapaAlerta.get(codigo);
    const s = a?.severidade;
    if (s === "success" || s === "warning" || s === "destructive" || s === "info" || s === "muted") {
      return s;
    }
    return "muted";
  }

  function rotuloDoAlerta(codigo: string | null): string {
    if (!codigo) return "";
    const a = mapaAlerta.get(codigo);
    if (a?.rotulo) return a.rotulo;
    return codigo.replace(/_/g, " ");
  }

  // DIMENSÃO-VIA-TABELA: os CDs do B2C vêm de centro_distribuicao.
  const {
    data: centrosData,
    isError: centrosErro,
    error: centrosErroObj,
  } = useCentrosB2c();
  const centros = useMemo(() => centrosData ?? [], [centrosData]);

  const qc = useQueryClient();

  // SUGESTÃO-OLHA-O-ESTOQUE: vw_b2c_sugestao_cd traz, por pedido aguardando
  // destino, o CD sugerido efetivo (pode ter trocado por saldo) e o saldo por
  // CD. SISTEMA SUGERE / HUMANO DECIDE — avisa, nunca bloqueia.
  const { data: sugestoesData } = useQuery({
    queryKey: ["b2c-sugestao-cd"],
    meta: { pesada: true },
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("vw_b2c_sugestao_cd")
        .select("shopify_pedido_id, cd_sugerido_original, cd_sugerido_efetivo, motivo_troca, saldo_por_cd, cd_irmao, irmao_id_externo");
      if (error) throw error;
      return data as (SugestaoCdB2c & { shopify_pedido_id: string })[];
    },
  });
  const sugestoesPorPedido = useMemo(
    () => new Map((sugestoesData ?? []).map((s) => [s.shopify_pedido_id, s])),
    [sugestoesData],
  );

  // ── SENTINELA-B2C · 22/09/2026 ───────────────────────────────────────────
  // A lista da fila vem de vw_gestao_b2c_pedido (~2,9s por execução), então
  // ela NÃO tem refetchInterval. Pedido novo nasce de webhook Shopify e
  // nenhuma mutation invalida o cache, logo a tela ficava parada até um F5.
  // A sentinela é uma RPC barata (~4ms) que só avisa que algo mudou; quem
  // manda recarregar é o operador, no clique — ele pode estar no meio de uma
  // seleção em lote de CD, e puxar o tapete seria pior que o problema.
  const { data: sinal, refetch: refetchSinal } = useSinalB2c();
  const [baseline, setBaseline] = useState<SinalB2c | null>(null);
  const [atualizandoFila, setAtualizandoFila] = useState(false);
  const carregamentoBaseline = useRef(0);

  useEffect(() => {
    if (!sinal) return;
    if (baseline === null || pedidosAtualizadoEm !== carregamentoBaseline.current) {
      carregamentoBaseline.current = pedidosAtualizadoEm;
      setBaseline(sinal);
    }
  }, [sinal, baseline, pedidosAtualizadoEm]);

  const filaMudou = sinalMudou(sinal, baseline);
  const novosNaLoja =
    sinal && baseline ? sinal.pedidos_qtd - baseline.pedidos_qtd : 0;

  // ATUALIZAÇÃO HÍBRIDA · 28/09/2026 — a faixa exigia clique mesmo com o
  // operador parado olhando a tela. Agora: ocioso e sem gesto em curso → a
  // fila se atualiza sozinha; ocupado → só uma pílula avisa, nada muda debaixo dele.
  const ocioso = useOciosidade(5000);
  const ocupado =
    selecionado !== null || marcados.size > 0 || confirmacao !== null || reprocesso !== null || trocaCd !== null || corrigirEndereco !== null;
  const emAndamento = useRef(false);
  const ultimoAuto = useRef(0);
  const [falhouAtualizar, setFalhouAtualizar] = useState(false);
  // Re-agenda o efeito quando o teto de 1 auto-refresh/20s segurou a vez.
  const [tickReagendar, setTickReagendar] = useState(0);

  // DESTAQUE: foto das linhas ANTES do refetch; a comparação com a lista nova é
  // em memória (sem query extra) e marca o que o operador precisa reparar.
  type FotoLinha = { estagio: string | null; proxima: string | null; rastreio: string | null; fila: string | null };
  const chaveLinha = (p: PedidoB2cRow) => p.shopify_id ?? p.order_name ?? "";
  const fotoLinha = (p: PedidoB2cRow): FotoLinha => ({
    estagio: p.estagio ?? null,
    proxima: p.proxima_acao ?? null,
    rastreio: `${p.tracking_number ?? ""}|${p.rastreio_estado ?? ""}`,
    fila: p.fila_status ?? null,
  });
  const fotoAntes = useRef<Map<string, FotoLinha> | null>(null);
  const [destacadas, setDestacadas] = useState<Set<string>>(new Set());

  useEffect(() => {
    const antes = fotoAntes.current;
    if (!antes || !pedidos) return;
    fotoAntes.current = null;
    const mudaram = new Set<string>();
    for (const p of pedidos) {
      const k = chaveLinha(p);
      if (!k) continue;
      const velho = antes.get(k);
      const novo = fotoLinha(p);
      if (
        !velho ||
        velho.estagio !== novo.estagio ||
        velho.proxima !== novo.proxima ||
        velho.rastreio !== novo.rastreio ||
        velho.fila !== novo.fila
      ) mudaram.add(k);
    }
    if (mudaram.size === 0) return;
    setDestacadas(mudaram);
    // ~5s: tempo de o olho achar a linha; depois o fundo volta com transição.
    const id = window.setTimeout(() => setDestacadas(new Set()), 5000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispara só quando a lista nova chega
  }, [pedidos]);

  /** Rotina ÚNICA de atualização (botão e automático). FAIL-LOUD: erro no toast,
   *  pílula fica e o baseline NÃO é re-semeado — senão a mudança sumiria calada. */
  async function atualizarFila() {
    if (emAndamento.current) return;
    emAndamento.current = true;
    setAtualizandoFila(true);
    fotoAntes.current = new Map(lista.map((p) => [chaveLinha(p), fotoLinha(p)]));
    try {
      // throwOnError: sem ele o invalidate resolve mesmo com o refetch falhando.
      await qc.invalidateQueries({ queryKey: ["lista", "vw_gestao_b2c_pedido"] }, { throwOnError: true });
      await qc.invalidateQueries({ queryKey: ["b2c-pipeline"] }, { throwOnError: true });
      const novo = await refetchSinal({ throwOnError: true });
      if (novo.data) {
        carregamentoBaseline.current = 0;
        setBaseline(novo.data);
      }
      setFalhouAtualizar(false);
    } catch (e) {
      fotoAntes.current = null;
      setFalhouAtualizar(true);
      toast.error("Não foi possível atualizar a fila.", { description: formatError(e) });
    } finally {
      emAndamento.current = false;
      setAtualizandoFila(false);
    }
  }

  const TETO_AUTO_MS = 20_000;
  useEffect(() => {
    // Depois de uma falha, não insiste sozinho: o operador decide pela pílula.
    if (!filaMudou || ocupado || !ocioso || falhouAtualizar || emAndamento.current) return;
    const espera = ultimoAuto.current + TETO_AUTO_MS - Date.now();
    if (espera > 0) {
      const id = window.setTimeout(() => setTickReagendar((t) => t + 1), espera);
      return () => window.clearTimeout(id);
    }
    ultimoAuto.current = Date.now();
    void atualizarFila();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- atualizarFila é estável na prática (lê refs)
  }, [filaMudou, ocupado, ocioso, falhouAtualizar, tickReagendar]);

  // Pílula só quando o automático não vai resolver: ocupado, mexendo, ou falhou.
  const mostrarPilula = filaMudou && (ocupado || !ocioso || falhouAtualizar);
  const horaAtualizada = pedidosAtualizadoEm
    ? new Date(pedidosAtualizadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : null;

  /** Grava a escolha do CD e libera a descida. FAIL-LOUD: erro do banco no toast. */
  async function escolherCd(pedidos: PedidoB2cRow[], centro: CentroB2c) {
    const alvos = pedidos.filter((p) => !!p.shopify_id);
    if (alvos.length === 0) return;
    setGravandoCd(true);
    const sucessos: PedidoB2cRow[] = [];
    const falhas: string[] = [];
    const semSaldoItens: number[] = [];
    const skusSemSaldo = new Set<string>();
    try {
      for (const p of alvos) {
        if (!p.shopify_id) continue;
        const { data: rpcData, error: erroRpc } = await supabase.rpc("fn_b2c_escolher_cd", {
          p_shopify_id: p.shopify_id,
          p_centro_codigo: centro.codigo,
        });
        if (erroRpc) falhas.push(`${p.order_name ?? p.shopify_id}: ${erroRpc.message}`);
        else {
          sucessos.push(p);
          const r = (rpcData ?? null) as { itens_sem_saldo?: number; skus_sem_saldo?: string[] } | null;
          if (Number(r?.itens_sem_saldo ?? 0) > 0) {
            semSaldoItens.push(Number(r?.itens_sem_saldo));
            (r?.skus_sem_saldo ?? []).forEach((s) => skusSemSaldo.add(s));
          }
        }
      }
    } finally {
      setGravandoCd(false);
      await qc.invalidateQueries({ queryKey: ["lista", "vw_gestao_b2c_pedido"] });
      await qc.invalidateQueries({ queryKey: ["b2c-pipeline"] });
      await qc.invalidateQueries({ queryKey: ["b2c-sugestao-cd"] });
    }
    if (falhas.length > 0) {
      toast.error(
        `${falhas.length} pedido(s) não foram enviados para ${nomeCurtoCd(centro)}.`,
        { description: falhas.slice(0, 6).join(" · ") },
      );
    }
    if (sucessos.length > 0) {
      toast.success(
        alvos.length === 1
          ? `Pedido enviado para ${nomeCurtoCd(centro)}. Desce ao Bling em até 10 min.`
          : `${sucessos.length} pedido(s) enviados para ${nomeCurtoCd(centro)}.`,
        {
          duration: 10_000,
          action: {
            label: "Desfazer",
            onClick: () => void desfazerEscolha(sucessos),
          },
        },
      );
      if (semSaldoItens.length > 0) {
        toast.warning(
          `Enviado para ${nomeCurtoCd(centro)} sem saldo de ${semSaldoItens.reduce((a, b) => a + b, 0)} item(ns)`,
          { description: [...skusSemSaldo].join(", ") },
        );
      }
      setMarcados(new Set());
    }
  }

  /**
   * DESFAZER-LOGO-DEPOIS: o banco só aceita enquanto a fila está pendente.
   * Sem otimismo: a tela só muda depois da confirmação; recusa vira toast
   * destrutivo com a mensagem real do banco.
   */
  async function desfazerEscolha(pedidos: PedidoB2cRow[]) {
    const alvos = pedidos.filter((p) => !!p.shopify_id);
    if (alvos.length === 0) return;
    setGravandoCd(true);
    let ok = 0;
    const falhas: string[] = [];
    try {
      for (const p of alvos) {
        try {
          await desfazerEscolhaCd(p.shopify_id!);
          ok += 1;
        } catch (e) {
          falhas.push(`${p.order_name ?? p.shopify_id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } finally {
      setGravandoCd(false);
      await qc.invalidateQueries({ queryKey: ["lista", "vw_gestao_b2c_pedido"] });
      await qc.invalidateQueries({ queryKey: ["b2c-pipeline"] });
      await qc.invalidateQueries({ queryKey: ["b2c-sugestao-cd"] });
    }
    if (falhas.length > 0) {
      toast.error(
        alvos.length === 1
          ? "Não foi possível desfazer a escolha."
          : `${falhas.length} escolha(s) não foram desfeitas.`,
        { description: falhas.slice(0, 6).join(" · ") },
      );
    }
    if (ok > 0) {
      toast.success(
        alvos.length === 1
          ? `Escolha desfeita — ${alvos[0].order_name ?? "o pedido"} voltou a aguardar CD.`
          : `${ok} escolha(s) desfeita(s) — pedidos aguardando CD de novo.`,
      );
    }
  }

  /** A sugestão da fila determina a confirmação; saldo continua sendo apenas aviso. */
  function pedirEscolha(pedidos: PedidoB2cRow[], centro: CentroB2c) {
    const divergentes = pedidos.filter((p) => divergeDaSugestao(p.cd_sugerido, centro.codigo));
    if (divergentes.length > 0) {
      const nomes = [...new Set(divergentes.map((p) => {
        const c = centros.find((x) => x.codigo === p.cd_sugerido);
        return c ? nomeCurtoCd(c) : p.cd_sugerido;
      }))];
      const semSaldo = pedidos.filter((p) => p.shopify_id &&
        Number(sugestoesPorPedido.get(p.shopify_id)?.saldo_por_cd?.[centro.codigo]?.sem_saldo ?? 0) > 0);
      const skus = new Set(semSaldo.flatMap((p) => p.shopify_id
        ? sugestoesPorPedido.get(p.shopify_id)?.saldo_por_cd?.[centro.codigo]?.skus ?? [] : []));
      setConfirmacao({
        pedidos, centro, sugeridoNome: nomes.join(", "),
        avisoSemSaldo: semSaldo.length > 0
          ? `${semSaldo.length} pedido(s) sem saldo em ${nomeCurtoCd(centro)}: ${[...skus].slice(0, 5).join(", ")}. O pedido desce mesmo assim e vai faltar produto para separar.`
          : null,
      });
      return;
    }
    void escolherCd(pedidos, centro);
  }

  async function confirmarTrocaCd() {
    const pedido = trocaCd;
    const estado = estadoTrocaCdQ.data;
    if (!pedido?.pedido_id || !estado?.pode || !trocaCdValida(estado.cd_atual, novoCd, motivoTrocaCd) || trocandoCd) return;
    setTrocandoCd(true);
    try {
      const { data, error } = await supabase.rpc("fn_pedido_trocar_cd" as never, {
        p_pedido_id: pedido.pedido_id,
        p_centro_codigo: novoCd,
        p_motivo: motivoTrocaCd.trim(),
        p_parametros: {},
      } as never);
      if (error) throw error;
      const resultado = data as unknown as ResultadoTrocaCd | null;
      if (resultado?.ok === false) throw new Error(resultado.erro ?? "A troca de CD não foi confirmada.");
      const mensagem = mensagemResultadoTrocaCd(resultado ?? {}, novoCd);
      if (!mensagem) throw new Error("A troca de CD retornou um resultado não reconhecido.");
      toast.success(mensagem);
      if (resultado?.status === "em_andamento") setSelecionado(pedido);
      setTrocaCd(null);
      setNovoCd("");
      setMotivoTrocaCd("");
      await Promise.all([
        invalidarPedido(qc, pedido.pedido_id),
        qc.invalidateQueries({ queryKey: ["lista", "vw_gestao_b2c_pedido"] }, { throwOnError: true }),
        qc.invalidateQueries({ queryKey: ["b2c-pipeline"] }, { throwOnError: true }),
      ]);
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setTrocandoCd(false);
    }
  }


  const filtrados = lista;
  const listaDoCd = lista;
  const contagensPorEstagio = useMemo(() => {
    if (cdFiltro === "todos") return null;
    const valores = new Map(gruposAgregado(pipelineQ.data?.agregados, "valor").map(g => [String(g.estagio ?? ""), Number(g.valor ?? 0)]));
    const suprimidos = new Map(gruposAgregado(pipelineQ.data?.agregados, "suprimidos").map(g => [String(g.estagio ?? ""), Number(g.valor ?? 0)]));
    const alertas = new Map(gruposAgregado(pipelineQ.data?.agregados, "alertas").map(g => [String(g.estagio ?? ""), Number(g.valor ?? 0)]));
    return Object.fromEntries((pipelineQ.data?.facetas.estagio ?? []).map(f => [String(f.valor ?? ""), { qtd: f.contagem, valor: valores.get(String(f.valor ?? "")) ?? 0, alerta: Math.max(0, (alertas.get(String(f.valor ?? "")) ?? 0) - (suprimidos.get(String(f.valor ?? "")) ?? 0)) }])) as Record<string, ContagemEstagio>;
  }, [cdFiltro, pipelineQ.data]);
  const alertaSemCd = numeroAgregado(pipelineQ.data?.agregados, "semCd");
  const contagemVisao = useMemo(() => {
    if (!pipelineQ.data) return { andamento: null, historico: null };
    let andamento = 0, historico = 0;
    for (const f of pipelineQ.data.facetas.estagio ?? []) {
      if ((ESTAGIOS_HISTORICO as readonly string[]).includes(String(f.valor ?? ""))) historico += f.contagem; else andamento += f.contagem;
    }
    return { andamento, historico };
  }, [pipelineQ.data]);

  /**
   * Devolve os pedidos travados para `pendente` via fn_fila_b2c_reprocessar.
   * FAIL-LOUD: a mensagem real do banco vai para o toast e a fila é recarregada.
   */
  async function devolverParaFila() {
    const alvos = reprocesso ?? [];
    const ids = alvos.map((p) => p.fila_id).filter((x): x is string => !!x);
    if (!ids.length) return;
    setReprocessando(true);
    try {
      const r = await reprocessarFilaB2c(ids, "bling", motivoReprocesso.trim());
      toast.success(`${r.devolvidos} pedido${r.devolvidos !== 1 ? "s" : ""} de volta na fila`, {
        description: [
          r.ignorados > 0
            ? `${r.ignorados} ignorado(s) por não estar(em) em erro.`
            : null,
          r.nota,
          AVISO_CRON_FILA,
        ].filter(Boolean).join(" "),
      });
      setReprocesso(null);
      setMotivoReprocesso("");
      setMarcados(new Set());
      await atualizarFila();
    } catch (e) {
      toast.error("Não foi possível devolver para a fila.", { description: formatError(e) });
    } finally {
      setReprocessando(false);
    }
  }

  /** Pedidos da página que ainda esperam destino — base da ação em lote. */
  const aguardandoDestino = useMemo(
    () => listaDoCd.filter((p) => p.fila_status === "aguardando_destino"),
    [listaDoCd],
  );

  const pedidosMarcados = useMemo(
    () => aguardandoDestino.filter((p) => p.shopify_id && marcados.has(p.shopify_id)),
    [aguardandoDestino, marcados],
  );

  /** Pedidos travados na descida — base da devolução para a fila, em lote. */
  const travadosNaFila = useMemo(
    () => listaDoCd.filter(podeReprocessar),
    [listaDoCd],
  );

  const marcadosTravados = useMemo(
    () => travadosNaFila.filter((p) => p.shopify_id && marcados.has(p.shopify_id)),
    [travadosNaFila, marcados],
  );

  // Trocar a seleção joga o operador de volta pra primeira página — senão ele
  // fica olhando uma página 7 que já não existe.
  // Não roda na montagem: a página que veio da URL (voltar do detalhe) fica.
  const primeiraSelecao = useRef(true);
  useEffect(() => {
    if (primeiraSelecao.current) {
      primeiraSelecao.current = false;
      return;
    }
    if (pagina !== 1) setPagina(1);
  }, [busca, uf, alerta, estagioParam, estadoTela.ordem, cdFiltro]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalPaginasB2c = Math.max(1, Math.ceil((resultado?.total ?? 0) / tamanhoPagina));
  const paginaAtual = Math.min(pagina, totalPaginasB2c);
  const paginaItens = lista;
  // DESPACHAR-JUNTO: selo de pedidos da mesma cliente, lido em lote só para a página.
  const irmaosB2c = useIrmaosExpedicao(paginaItens.map((p) => p.pedido_id ?? ""));
  const instrucoesB2c = useInstrucoesLista(paginaItens.map((p) => p.pedido_id ?? ""));
  if (instrucoesB2c.error) throw instrucoesB2c.error;
  useEffect(() => { setMarcados(new Set()); }, [pagina, buscaEfetiva, uf, alerta, estagioParam, cdFiltro]);

  useFocoAoVoltar({
    pronto: !isLoading,
    idsVisiveis: paginaItens.map((p) => String(p.pedido_id ?? p.shopify_id ?? "")),
    aoNaoEncontrar: (id) =>
      toast.info("O pedido aberto saiu desta lista", {
        action: { label: "Abrir", onClick: () => navigate(`/pedidos/${id}`) },
      }),
  });
  // A lista rola com a janela.
  useRestaurarScroll(null, !isLoading);


  const copiar = (v: string, label: string) => {
    void navigator.clipboard.writeText(v);
    toast.success(`${label} copiado.`);
  };

  return (
    <PageShell>
      <CasaPageHeader
        breadcrumb={[{ label: "Vendas" }, { label: "Loja B2C" }]}
        title="Loja · B2C"
        subtitle="Pedidos da loja Shopify. Pagamento vem resolvido na porta — o funil aqui é faturar, expedir, rastrear e entregar."
        // Exportação leva a base para fora: nível 3 (Coordenador) para cima — o componente se autoprotege.
        actions={<ExportarB2cButton params={listaParams} />}
      />

      {carregandoPermissoes ? (
        <CarregandoAba />
      ) : !primeiraPermitida ? (
        <div className="rounded-md border border-border bg-muted/40 px-3 py-6 text-sm text-muted-foreground text-center">
          Você não tem acesso a nenhuma aba desta tela.
        </div>
      ) : (
        <Tabs value={abaEfetiva ?? abaSolicitada} onValueChange={setAba} className="space-y-4">
          <TabsList>
            <AbaPermitida slug="tela.b2c">
              <TabsTrigger value="fila">Fila</TabsTrigger>
            </AbaPermitida>
            <AbaPermitida slug="tela.dash_b2c">
              <TabsTrigger value="dash">Dash</TabsTrigger>
            </AbaPermitida>
          </TabsList>

        <TabsContent
          value="fila"
          className="space-y-4"
          style={{ "--fila-topo-colado": `${ALTURA_CASA_HEADER + alturaPipeline}px` } as CSSProperties}
        >
          <ConteudoAba slug="tela.b2c">
          <div
            ref={pipelineRef}
            className="sticky top-16 z-20 -mx-6 space-y-2 border-b border-border bg-background px-6 py-2"
          >
            <div className="flex flex-wrap items-center gap-3">
              <ToggleVisaoLista valor={visao} onChange={(v) => {
                const next = new URLSearchParams(searchParams);
                if (v === "andamento") next.delete("visao"); else next.set("visao", v);
                next.delete("estagio"); next.delete("pagina");
                setSearchParams(next);
              }} andamento={contagemVisao.andamento} historico={contagemVisao.historico} />
              <ToggleCdB2c centros={centros} valor={cdFiltro} onChange={setCdFiltro} />
            </div>
            {visao === "andamento" && <PipelineB2c
              ocultarEstagios={ESTAGIOS_HISTORICO}
              estagioAtivo={estagioParam}
              onClickEstagio={(e) => setEstagio(e)}
              onLimparFiltro={() => setEstagio(null)}
              reducaoAlerta={reducaoAlerta}
              contagens={contagensPorEstagio}
              alertaSemCd={alertaSemCd}
            />}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Buscar por pedido ou cliente…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="w-[240px]"
            />
            <Select value={estagioParam ?? "todos"} onValueChange={(v) => setEstagio(v === "todos" ? null : v)}>
              <SelectTrigger className="w-[190px]">
                <SelectValue placeholder="Estágio" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Estágio: todos</SelectItem>
                {gruposAgregado(resumoQ.data?.agregados, "estagios").filter(g => g.estagio).sort((a, b) => String(a.estagio_rotulo ?? a.estagio).localeCompare(String(b.estagio_rotulo ?? b.estagio), "pt-BR")).map(g => (
                  <SelectItem key={String(g.estagio)} value={String(g.estagio)}>
                    {String(g.estagio_rotulo ?? g.estagio)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={uf} onValueChange={setUf}>
              <SelectTrigger className="w-[140px]">
                <SelectValue placeholder="UF" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas as UFs</SelectItem>
                {ufs.map((u) => (
                  <SelectItem key={u} value={u}>
                    {u}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={alerta} onValueChange={setAlerta}>
              <SelectTrigger className="w-[210px]">
                <SelectValue placeholder="Alerta" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Alerta: todos</SelectItem>
                {[...alertas].sort((a, b) => rotuloDoAlerta(a).localeCompare(rotuloDoAlerta(b), "pt-BR")).map((a) => (
                  <SelectItem key={a} value={a}>
                    {rotuloDoAlerta(a)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              {resultado?.total ?? 0} pedido{resultado?.total !== 1 ? "s" : ""} · {filaAtiva.qtd} em
              andamento ({formatBRL(filaAtiva.valor)})
            </span>
            {ordenacao && (
              <span className="text-xs text-muted-foreground">
                · ordenado por {ordenacao.coluna === "proxima_acao" ? "próxima ação" : ordenacao.coluna}{" "}
                ({ordenacao.dir === "asc" ? "crescente" : "decrescente"})
              </span>
            )}
          </div>

          {isError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Erro ao carregar os pedidos da loja: {(error as Error)?.message ?? "erro desconhecido"}
            </div>
          )}

          {alertasDimErro && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Dimensão de alertas não carregou. Os selos abaixo estão sem cor e sem rótulo oficial, então um alerta grave pode estar aparecendo em cinza.{" "}
              {(alertasDimErroObj as Error)?.message ?? "erro desconhecido"}
            </div>
          )}

          {centrosErro && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              Centros de distribuição não carregaram. Sem eles não é possível escolher o CD nem
              filtrar a tela.{" "}
              {(centrosErroObj as Error)?.message ?? "erro desconhecido"}
            </div>
          )}

          <BarraLoteCd
            qtd={pedidosMarcados.length}
            centros={centros}
            processando={gravandoCd}
            onEnviar={(c) => pedirEscolha(pedidosMarcados, c)}
            onLimpar={() => setMarcados(new Set())}
          />

          {marcadosTravados.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
              <span>
                {marcadosTravados.length} pedido{marcadosTravados.length !== 1 ? "s" : ""} travado
                {marcadosTravados.length !== 1 ? "s" : ""} na descida ao Bling.
              </span>
              <div className="flex items-center gap-2">
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={carregandoPermFila || !podeDevolverFila}
                          onClick={() => setReprocesso(marcadosTravados)}
                        >
                          <RotateCcw className="mr-2 h-3.5 w-3.5" />
                          Devolver para a fila
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{dicaDevolverFila}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <Button size="sm" variant="ghost" onClick={() => setMarcados(new Set())}>
                  Limpar
                </Button>
              </div>
            </div>
          )}

          {!isError && (
            <Card className="border-border bg-card shadow-sm">
              <CardContent className="p-0">
                {/* SENTINELA-B2C: contêiner de altura ZERO e sticky — a pílula flutua
                    sobre o canto da tabela sem empurrar filtros nem linhas. */}
                <div className="pointer-events-none sticky top-[calc(var(--fila-topo-colado)+0.25rem)] z-30 flex h-0 justify-end pr-2">
                  {mostrarPilula && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="pointer-events-auto mt-1 flex items-center gap-2 rounded-full border border-border bg-popover px-3 py-1 text-xs text-popover-foreground shadow-md"
                    >
                      <span className="font-medium">
                        {novosNaLoja > 0 ? `Fila mudou · +${novosNaLoja} novos` : "Fila mudou"}
                      </span>
                      <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={atualizandoFila} onClick={atualizarFila}>
                        {atualizandoFila && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                        Atualizar
                      </Button>
                      {horaAtualizada && (
                        <span className="text-muted-foreground">atualizada às {horaAtualizada}</span>
                      )}
                    </div>
                  )}
                </div>
                <TooltipProvider>
                    <Table containerClassName="overflow-visible" className="table-fixed [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:text-xs">
                      <colgroup>
                        <col style={{ width: 32 }} /><col style={{ width: "9%" }} /><col style={{ width: "10%" }} /><col style={{ width: "10%" }} />
                        <col /><col style={{ width: "7%" }} /><col style={{ width: "8%" }} /><col style={{ width: "26%" }} /><col style={{ width: 120 }} />
                      </colgroup>
                      <TableHeader>
                        <TableRow className={LINHA_CABECALHO_COLADO}>
                          <TableHead className="w-8">
                            {aguardandoDestino.length > 0 && (
                              <Checkbox
                                checked={
                                  pedidosMarcados.length > 0 &&
                                  pedidosMarcados.length === aguardandoDestino.length
                                }
                                aria-label="Marcar todos aguardando destino"
                                onCheckedChange={(v) =>
                                  setMarcados(
                                    v
                                      ? new Set(
                                          aguardandoDestino
                                            .map((p) => p.shopify_id)
                                            .filter((x): x is string => !!x),
                                        )
                                      : new Set(),
                                  )
                                }
                              />
                            )}
                          </TableHead>
                          <CabecalhoOrdenavel rotulo="Pedido" dir={ordenacao?.coluna === "pedido" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("pedido")} />
                          <CabecalhoOrdenavel rotulo="Bling / NF" dir={ordenacao?.coluna === "bling" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("bling")} />
                          <CabecalhoOrdenavel rotulo="Data / Idade" dir={ordenacao?.coluna === "data" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("data")} />
                          <CabecalhoOrdenavel rotulo="Cliente" dir={ordenacao?.coluna === "cliente" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("cliente")} />
                          <CabecalhoOrdenavel rotulo="CD" dir={ordenacao?.coluna === "cd" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("cd")} />
                          <CabecalhoOrdenavel rotulo="Valor" className="text-right" alinharDireita dir={ordenacao?.coluna === "valor" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("valor")} />
                          <CabecalhoOrdenavel rotulo="Situação" dir={ordenacao?.coluna === "estagio" ? ordenacao.dir : null} onOrdenar={() => ordenarPor("estagio")} />
                          <TableHead className="text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {isLoading ? (
                          <TableRow>
                            <TableCell colSpan={9} className="py-8 text-center">
                              <Skeleton className="mx-auto h-4 w-32" />
                            </TableCell>
                          </TableRow>
                        ) : filtrados.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                              Nenhum pedido nesta seleção.
                            </TableCell>
                          </TableRow>
                        ) : (
                          paginaItens.map((p, idx) => (
                            <TableRow
                              key={`${p.shopify_id ?? p.order_name ?? "sem-id"}-${idx}`}
                              data-foco-id={p.pedido_id ?? p.shopify_id ?? undefined}
                              onClick={() => setSelecionado(p)}
                              className={cn(
                                "cursor-pointer transition-colors duration-700",
                                Number(p.horas_aguardando_cd ?? 0) > 2 && "bg-warning/5",
                                destacadas.has(chaveLinha(p)) && "bg-primary/10",
                              )}
                            >
                              <TableCell className="w-8" onClick={(e) => e.stopPropagation()}>
                                {(p.fila_status === "aguardando_destino" || podeReprocessar(p)) && p.shopify_id && (
                                  <Checkbox
                                    checked={marcados.has(p.shopify_id)}
                                    aria-label={`Marcar pedido ${p.order_name ?? ""}`}
                                    onCheckedChange={(v) =>
                                      setMarcados((atual) => {
                                        const next = new Set(atual);
                                        if (v) next.add(p.shopify_id!);
                                        else next.delete(p.shopify_id!);
                                        return next;
                                      })
                                    }
                                  />
                                )}
                              </TableCell>
                              <TableCell className="truncate">
                                <span className="font-mono text-xs">{txt(p.order_name)}</span>
                                {p.pedido_id && instrucoesB2c.data?.get(p.pedido_id) && (
                                  <span className="ml-1 inline-flex align-middle"><IconeObservacaoVD instrucao={instrucoesB2c.data.get(p.pedido_id)} /></span>
                                )}
                                {p.pedido_id && irmaosB2c.data?.get(p.pedido_id) && (
                                  <span className="ml-1 inline-flex align-middle"><SeloMesmaCliente grupo={irmaosB2c.data.get(p.pedido_id)} /></span>
                                )}
                                {p.alerta && !alertaSuprimidoPorFila(p) && (
                                  <div className="mt-1">
                                    {p.bloqueio_motivo ? (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span>
                                            <Selo estado={severidadeDoAlerta(p.alerta)}>
                                              {rotuloDoAlerta(p.alerta)}
                                            </Selo>
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          <div className="max-w-xs space-y-1">
                                            <p className="text-sm">{p.bloqueio_motivo}</p>
                                            {p.bloqueio_tentativas != null && (
                                              <p className="text-xs text-muted-foreground">
                                                {p.bloqueio_tentativas} tentativa
                                                {p.bloqueio_tentativas === 1 ? "" : "s"}, última em{" "}
                                                {fmtDataHora(p.bloqueio_em)}
                                              </p>
                                            )}
                                          </div>
                                        </TooltipContent>
                                      </Tooltip>
                                    ) : (
                                      <Selo estado={severidadeDoAlerta(p.alerta)}>
                                        {rotuloDoAlerta(p.alerta)}
                                      </Selo>
                                    )}
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {(() => {
                                  // NÚMERO-CURTO (19/09/2026): a fila do Bling carrega o
                                  // número curto (ex.: 596), casado no hook por
                                  // shopify_pedido_id. O id interno (ex.: 26914201352) é a
                                  // chave da API — fica na linha secundária, para suporte.
                                  const numeroFila = p.fila_bling_pedido_numero;
                                  // A view já traz o estado da descida (colunas fila_*).
                                  const f = p.pedido_ausente
                                    ? { status: p.fila_status, bling_pedido_id: p.fila_bling_pedido_id }
                                    : null;
                                  if (f?.status && f.status !== "pausado") {
                                    return (
                                      <div className="flex flex-col items-start gap-0.5">
                                        {numeroFila && (
                                          <button
                                            type="button"
                                            title="Copiar número do pedido Bling"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              copiar(numeroFila, "Pedido Bling");
                                            }}
                                            className="inline-flex items-center gap-1 font-mono text-xs transition-colors hover:text-gold"
                                          >
                                            <span>#{numeroFila}</span>
                                            <Copy className="h-3 w-3 text-muted-foreground" />
                                          </button>
                                        )}
                                        {!numeroFila && f.status === "enviado" && f.bling_pedido_id && (
                                          <button
                                            type="button"
                                            title="Copiar id interno do pedido no Bling (chave da API)"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              copiar(f.bling_pedido_id!, "Id Bling");
                                            }}
                                            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-gold"
                                          >
                                            <span className="text-[10px] uppercase">id</span>
                                            <span className="font-mono">#{f.bling_pedido_id}</span>
                                            <Copy className="h-3 w-3" />
                                          </button>
                                        )}
                                        {numeroFila && f.bling_pedido_id && (
                                          <span
                                            className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground"
                                            title="Id interno no Bling — chave da API, para suporte"
                                          >
                                            id {f.bling_pedido_id}
                                          </span>
                                        )}
                                        {/* TENTATIVAS NO SELO: hoje um pedido em 2ª tentativa e um
                                            recém-enfileirado ficam idênticos na tela — o operador não
                                            distingue "esperando a janela" de "já falhou duas vezes". */}
                                        {(f.status === "pendente" || f.status === "processando") && (
                                          <span className="text-xs text-muted-foreground">
                                            {f.status === "pendente" && p.fila_tentativas && p.fila_tentativas > 0
                                              ? `na fila (${p.fila_tentativas}/3)`
                                              : "na fila"}
                                          </span>
                                        )}
                                        {f.status === "aguardando_destino" && (
                                          <span className="text-xs text-muted-foreground">
                                            aguardando escolha do CD
                                          </span>
                                        )}
                                        {f.status === "erro" && (
                                          p.fila_ultimo_erro?.trim() ? (
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <span className="inline-flex">
                                                  <Selo estado="destructive">
                                                    erro ({p.fila_tentativas ?? 3}/3)
                                                  </Selo>
                                                </span>
                                              </TooltipTrigger>
                                              {/* RESPOSTA-DO-BLING-INTEIRA: sem truncar, é onde está o motivo. */}
                                              <TooltipContent className="max-w-[380px] whitespace-pre-wrap break-words">
                                                {p.fila_ultimo_erro}
                                              </TooltipContent>
                                            </Tooltip>
                                          ) : (
                                            <Selo estado="destructive">
                                              erro ({p.fila_tentativas ?? 3}/3)
                                            </Selo>
                                          )
                                        )}
                                        {f.status === "enviado" && (
                                          <Selo estado="success">No Bling</Selo>
                                        )}
                                      </div>
                                    );
                                  }
                                  // Espelho (pedidos antigos): o número curto chegava pelo
                                  // pedidos_venda — a fila manda quando tem os dois.
                                  const numeroEspelho =
                                    p.fila_bling_pedido_numero ?? p.bling_pedido_numero;
                                  return numeroEspelho || p.nf_refs ? (
                                    <div className="flex flex-col items-start gap-0.5">
                                      {numeroEspelho && (
                                        <button
                                          type="button"
                                          title="Copiar número do pedido Bling"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            copiar(numeroEspelho, "Pedido Bling");
                                          }}
                                          className="inline-flex items-center gap-1 font-mono text-xs transition-colors hover:text-gold"
                                        >
                                          <span>#{numeroEspelho}</span>
                                          <Copy className="h-3 w-3 text-muted-foreground" />
                                        </button>
                                      )}
                                      {p.nf_refs && (
                                        <button
                                          type="button"
                                          title="Copiar NF"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            copiar(p.nf_refs!, "NF");
                                          }}
                                          className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground transition-colors hover:text-gold"
                                        >
                                          <span>NF {p.nf_refs}</span>
                                          <Copy className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">—</span>
                                  );
                                })()}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-xs">
                                {fmtDataHora(p.created_at_shopify)}
                                <div className="text-muted-foreground">{diasTexto(p.dias_no_estagio)}</div>
                              </TableCell>
                              <TableCell className="max-w-[220px] text-xs">
                                <div className="truncate">{txt(p.cliente)}</div>
                                <div className="truncate text-muted-foreground">
                                  {txt(p.shipping_city)}
                                  {p.shipping_province ? `/${p.shipping_province}` : ""}
                                </div>
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                <CelulaCdEfetivo pedido={p} />
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                                {/* Financeiro: só aparece quando há problema real. */}
                                {p.coerencia_status === "divergente" && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className="inline-flex text-warning">
                                        <AlertTriangle className="h-3.5 w-3.5" />
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent>Itens não batem com o total do pedido</TooltipContent>
                                  </Tooltip>
                                )}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="ml-1">{formatBRL(p.total)}</span>
                                  </TooltipTrigger>
                                  <TooltipContent>Frete: {formatBRL(p.shipping_cost)}</TooltipContent>
                                </Tooltip>
                              </TableCell>
                              <TableCell className="text-xs">
                                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                                {(() => {
                                  const selo = (
                                    <Selo estado={p.estagio === "cancelado" ? "destructive" : p.eh_final ? "success" : "info"}>
                                      {txt(p.estagio_rotulo)}
                                    </Selo>
                                  );
                                  if (p.estagio === "encerrado" && p.encerrado_motivo) {
                                    return (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="inline-flex flex-col items-start gap-0.5">
                                            {selo}
                                            <span className="max-w-[180px] truncate text-[10px] text-muted-foreground">{p.encerrado_motivo}</span>
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent className="max-w-[320px]">
                                          Encerrado em {fmtDataHora(p.encerrado_em)}: {p.encerrado_motivo}
                                        </TooltipContent>
                                      </Tooltip>
                                    );
                                  }
                                  if (p.estagio === "entregue" && p.entrega_fonte === "declarado") {
                                    return (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="inline-flex flex-col items-start gap-0.5">
                                            {selo}
                                            <span className="max-w-[180px] truncate text-[10px] text-muted-foreground">{p.entregue_motivo ?? "Entrega declarada à mão"}</span>
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent className="max-w-[320px]">
                                          Entrega declarada{p.entrega_declarada_em ? ` em ${fmtDataHora(p.entrega_declarada_em)}` : ""}{p.entregue_motivo ? `: ${p.entregue_motivo}` : ""}
                                        </TooltipContent>
                                      </Tooltip>
                                    );
                                  }
                                  const dica = p.estagio_fonte
                                    ? TOOLTIP_ESTAGIO_FONTE[p.estagio_fonte]
                                    : undefined;
                                  return dica ? (
                                    <Tooltip>
                                      {/* Selo não repassa ref: o span é o gatilho do tooltip */}
                                      <TooltipTrigger asChild>
                                        <span className="inline-flex">{selo}</span>
                                      </TooltipTrigger>
                                      <TooltipContent className="max-w-[280px]">{dica}</TooltipContent>
                                    </Tooltip>
                                  ) : (
                                    selo
                                  );
                                })()}
                                {(() => {
                                  if (p.fila_status === "aguardando_destino") {
                                    return (
                                      <EscolhaCdCelula
                                        pedido={p}
                                        centros={centros}
                                        processando={gravandoCd}
                                        sugestao={p.shopify_id ? sugestoesPorPedido.get(p.shopify_id) : undefined}
                                        onEscolher={(ped, c) => pedirEscolha([ped], c)}
                                      />
                                    );
                                  }
                                  if (p.fila_status === "erro" && p.fila_ultimo_erro?.trim()) {
                                    return (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="block truncate cursor-help text-destructive">
                                            {truncarErro(p.fila_ultimo_erro)}
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent className="max-w-[380px] whitespace-pre-wrap break-words">
                                          {p.fila_ultimo_erro}
                                        </TooltipContent>
                                      </Tooltip>
                                    );
                                  }
                                  if (p.fila_status === "pausado") {
                                    return (
                                      <span className="block truncate text-muted-foreground">
                                        {proximaAcaoExibida(p)}
                                      </span>
                                    );
                                  }
                                  const linha = linhaSituacao(p.estagio_rotulo, proximaAcaoExibida(p));
                                  return linha ? (
                                    <span className="min-w-0 max-w-full truncate text-muted-foreground" title={linha}>{linha}</span>
                                  ) : null;
                                })()}
                                {p.bloqueio_motivo && !alertaSuprimidoPorFila(p) && (
                                  (() => {
                                    const partes = p.bloqueio_motivo
                                      .split(" · ")
                                      .map((s) => s.trim())
                                      .filter(Boolean);
                                    if (partes.length > 1) {
                                      return (
                                        <ul className="list-disc list-inside text-xs text-destructive">
                                          {partes.map((parte, idx) => (
                                            <li key={idx}>{parte}</li>
                                          ))}
                                        </ul>
                                      );
                                    }
                                    return (
                                      <p className="truncate text-xs text-destructive" title={partes[0]}>{partes[0]}</p>
                                    );
                                  })()
                                )}
                                {(() => {
                                  const selo = seloRastreio(p);
                                  const codigo = p.tracking_number ? (
                                    <div className="flex items-center gap-1">
                                      <span className="font-mono text-xs">{p.tracking_number}</span>
                                      <button
                                        type="button"
                                        title="Copiar código"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          copiar(p.tracking_number!, "Código de rastreio");
                                        }}
                                        className="text-muted-foreground transition-colors hover:text-gold"
                                      >
                                        <Copy className="h-3.5 w-3.5" />
                                      </button>
                                      {p.tracking_url && (
                                        <a
                                          href={p.tracking_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title="Abrir rastreio"
                                          onClick={(e) => e.stopPropagation()}
                                          className="text-muted-foreground transition-colors hover:text-gold"
                                        >
                                          <ExternalLink className="h-3.5 w-3.5" />
                                        </a>
                                      )}
                                    </div>
                                  ) : null;
                                  if (!selo || !codigo) return codigo;
                                  // CONFIRMACAO-DUPLA-DE-ENTREGA (30/09/2026): o
                                  // chip ganha tooltip com o último evento dos
                                  // Correios e a fonte que confirmou a entrega;
                                  // a fonte aparece como texto discreto ao lado.
                                  const fonteEntrega =
                                    p.rastreio_fonte === "correios"
                                      ? "Correios"
                                      : p.rastreio_fonte === "shopify"
                                        ? "Shopify"
                                        : null;
                                  const tooltipLinhas = [
                                    selo.tooltip ?? null,
                                    p.rastreio_status
                                      ? `${p.rastreio_status}${p.rastreio_atualizado_em ? ` · ${fmtDataHora(p.rastreio_atualizado_em)}` : ""}`
                                      : null,
                                    p.rastreio_entregue && fonteEntrega && p.rastreio_confirmado_em
                                      ? `Entrega confirmada por ${fonteEntrega} em ${fmtDataHora(p.rastreio_confirmado_em)}`
                                      : null,
                                  ].filter((l): l is string => !!l);
                                  const chip = linhaSituacao(p.estagio_rotulo, selo.rotulo) ? <Selo estado={selo.estado}>{selo.rotulo}</Selo> : null;
                                  return (
                                    <div className="flex flex-wrap items-center gap-x-2">
                                      {codigo}
                                      <div className="flex items-center gap-1.5">
                                        {chip && tooltipLinhas.length > 0 ? (
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <span className="inline-flex">{chip}</span>
                                            </TooltipTrigger>
                                            <TooltipContent className="max-w-[260px]">
                                              <div className="space-y-1">
                                                {tooltipLinhas.map((linha, i) => (
                                                  <p key={i}>{linha}</p>
                                                ))}
                                              </div>
                                            </TooltipContent>
                                          </Tooltip>
                                        ) : (
                                          chip
                                        )}
                                        {p.rastreio_entregue && fonteEntrega && (
                                          <span className="text-[10px] text-muted-foreground">{fonteEntrega}</span>
                                        )}
                                        {p.divergencia_entrega && (
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <span className="inline-flex">
                                                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                                              </span>
                                            </TooltipTrigger>
                                            <TooltipContent className="max-w-[260px]">
                                              Shopify marcou como entregue; a timeline dos Correios ainda não confirmou.
                                            </TooltipContent>
                                          </Tooltip>
                                        )}
                                      </div>
                                      {!p.rastreio_entregue && (p.rastreio_dias_sem_evento ?? 0) > 7 && (
                                        <p className="text-[10px] text-warning-strong">
                                          {p.rastreio_dias_sem_evento} d sem movimento
                                        </p>
                                      )}
                                    </div>
                                  );
                                })()}
                                </div>
                              </TableCell>
                              <TableCell onClick={(e) => e.stopPropagation()}>
                                <div className="flex flex-wrap items-center justify-end gap-0.5">
                                {p.pedido_id && (
                                  <BotaoTrocaCd
                                    variante="icone"
                                    pedidoId={p.pedido_id}
                                    disabled={gravandoCd || trocandoCd}
                                    onTrocar={() => { setNovoCd(""); setMotivoTrocaCd(""); setTrocaCd(p); }}
                                  />
                                )}
                                <EncerrarCasoB2c pedido={p} />
                                {temNivel(4) && p.pedido_id && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:text-destructive"
                                        aria-label={`Cancelar ou devolver pedido ${p.order_name ?? ""}`}
                                        onClick={() => setCancelarPedidoId(p.pedido_id!)}>
                                        <Ban className="h-3.5 w-3.5" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>Cancelar / Devolver</TooltipContent>
                                  </Tooltip>
                                )}
                                {p.bloqueio_motivo !== null && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span>
                                        <Button size="icon" variant="ghost" className="h-7 w-7"
                                          disabled={carregandoPermFila || !podeDevolverFila || !p.pedido_id}
                                          aria-label={`Corrigir endereço do pedido ${p.order_name ?? ""} e reenviar à XPM`}
                                          onClick={() => setCorrigirEndereco(p)}>
                                          <MapPin className="h-3.5 w-3.5" />
                                        </Button>
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent>{carregandoPermFila ? "Verificando permissão…" : !podeDevolverFila ? "Sem permissão para devolver pedidos à fila" : !p.pedido_id ? "Pedido não encontrado no SNCF" : "Corrigir endereço e reenviar à XPM"}</TooltipContent>
                                  </Tooltip>
                                )}
                                {podeReprocessar(p) && (
                                   <Tooltip>
                                     <TooltipTrigger asChild>
                                       <span>
                                         <Button
                                           size="icon"
                                           variant="ghost"
                                           className="h-7 w-7"
                                           disabled={carregandoPermFila || !podeDevolverFila}
                                           aria-label={`Devolver pedido ${p.order_name ?? ""} para a fila`}
                                           onClick={() => setReprocesso([p])}
                                         >
                                           <RotateCcw className="h-3.5 w-3.5" />
                                         </Button>
                                       </span>
                                     </TooltipTrigger>
                                     <TooltipContent>{dicaDevolverFila}</TooltipContent>
                                   </Tooltip>
                                )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                </TooltipProvider>
                <RodapePaginacao
                  total={resultado?.total ?? 0}
                  pagina={paginaAtual}
                  tamanhoPagina={tamanhoPagina}
                  chavePreferencia={CHAVE_PAGINA_B2C}
                  onPagina={setPagina}
                  onTamanhoPagina={(n) => setTamanhoPagina(n as PageSizeOption)}
                  extraDireita={
                    <span className="flex items-center gap-3">
                      <SincBlingRodape />
                      <FrescorFila dataUpdatedAt={pedidosAtualizadoEm} />
                    </span>
                  }
                />
              </CardContent>
            </Card>
          )}
          </ConteudoAba>
        </TabsContent>

        <TabsContent value="dash">
          <ConteudoAba slug="tela.dash_b2c">
            <DashB2c pedidos={lista} isLoading={isLoading} />
          </ConteudoAba>
        </TabsContent>
      </Tabs>
      )}

      <ConfirmaCdDivergente
        open={confirmacao !== null}
        onOpenChange={(v) => !v && setConfirmacao(null)}
        sugeridoNome={confirmacao?.sugeridoNome ?? null}
        escolhidoNome={confirmacao ? nomeCurtoCd(confirmacao.centro) : null}
        avisoSemSaldo={confirmacao?.avisoSemSaldo ?? null}
        onConfirmar={() => {
          if (confirmacao) void escolherCd(confirmacao.pedidos, confirmacao.centro);
          setConfirmacao(null);
        }}
      />

      <Dialog open={trocaCd !== null} onOpenChange={(v) => {
        if (!v && !trocandoCd) { setTrocaCd(null); setNovoCd(""); setMotivoTrocaCd(""); }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trocar CD — {trocaCd?.order_name}</DialogTitle>
            <DialogDescription>CD atual: {estadoTrocaCdQ.data?.cd_atual ?? trocaCd?.cd_escolhido_nome ?? trocaCd?.cd_escolhido_codigo}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {estadoTrocaCdQ.isPending && <Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando estado da troca" />}
            {estadoTrocaCdQ.isError && (
              <div className="space-y-2" role="alert">
                <p className="text-sm text-destructive">{formatError(estadoTrocaCdQ.error)}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void estadoTrocaCdQ.refetch()}>Tentar novamente</Button>
              </div>
            )}
            <AvisoPosDescidaTrocaCd estado={estadoTrocaCdQ.data} />
            <div className="space-y-1.5">
              <Label htmlFor="novo-cd-b2c">CD</Label>
              <Select value={novoCd} onValueChange={setNovoCd} disabled={trocandoCd || !estadoTrocaCdQ.isSuccess}>
                <SelectTrigger id="novo-cd-b2c"><SelectValue placeholder="Selecione o CD" /></SelectTrigger>
                <SelectContent>
                  {(estadoTrocaCdQ.data?.destinos ?? []).map((c) => (
                    <SelectItem key={c.codigo} value={c.codigo}>
                      <span className="flex items-center gap-2">{c.rotulo || c.codigo}<CdCoberturaTag cobertura={coberturaTroca.porCodigo.get(c.codigo)} /></span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {estadoTrocaCdQ.isSuccess && !estadoTrocaCdQ.data.destinos.length && <p className="text-sm text-muted-foreground">Nenhum CD de destino disponível.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="motivo-troca-cd-b2c">Motivo (obrigatório)</Label>
              <Textarea id="motivo-troca-cd-b2c" value={motivoTrocaCd} onChange={(e) => setMotivoTrocaCd(e.target.value)} disabled={trocandoCd} rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={trocandoCd} onClick={() => { setTrocaCd(null); setNovoCd(""); setMotivoTrocaCd(""); }}>Cancelar</Button>
            <Button disabled={trocandoCd || !estadoTrocaCdQ.data?.pode || !trocaCdValida(estadoTrocaCdQ.data.cd_atual, novoCd, motivoTrocaCd)} onClick={() => void confirmarTrocaCd()}>
              {trocandoCd && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DEVOLVER-PARA-A-FILA: motivo obrigatório, e a resposta da RPC é o que a tela conta. */}
      <Dialog
        open={reprocesso !== null}
        onOpenChange={(v) => {
          if (reprocessando) return;
          if (!v) { setReprocesso(null); setMotivoReprocesso(""); }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Devolver {reprocesso?.length ?? 0} pedido{(reprocesso?.length ?? 0) !== 1 ? "s" : ""} para a fila do Bling?
            </DialogTitle>
            <DialogDescription>{AVISO_CRON_FILA}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm">
              {(reprocesso ?? []).map((p) => p.order_name ?? "sem número").join(", ")}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="motivo-reprocesso">Motivo (obrigatório)</Label>
              <Textarea
                id="motivo-reprocesso"
                rows={3}
                value={motivoReprocesso}
                onChange={(e) => setMotivoReprocesso(e.target.value)}
                placeholder="Ex.: card do produto corrigido no Bling"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={reprocessando}
              onClick={() => { setReprocesso(null); setMotivoReprocesso(""); }}
            >
              Cancelar
            </Button>
            <Button
              disabled={reprocessando || !motivoReprocesso.trim() || !reprocesso?.length}
              onClick={() => void devolverParaFila()}
            >
              {reprocessando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Devolver para a fila
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {corrigirEndereco && (
        <CorrigirEnderecoXpmDialog pedido={corrigirEndereco} permitido={!carregandoPermFila && podeDevolverFila}
          onFechar={() => setCorrigirEndereco(null)} atualizarFila={atualizarFila} />
      )}

      <DeclararCancelamentoDialog
        pedidoId={cancelarPedidoId ?? undefined}
        open={!!cancelarPedidoId}
        onOpenChange={(o) => { if (!o) setCancelarPedidoId(null); }}
      />
      <PedidoB2cDrawer
        pedido={selecionado}
        open={selecionado !== null}
        onOpenChange={(o) => !o && setSelecionado(null)}
        onTrocarCd={(pedido) => { setNovoCd(""); setMotivoTrocaCd(""); setTrocaCd(pedido); }}
        onMudou={() => qc.invalidateQueries({}, { throwOnError: true })}
      />
    </PageShell>
  );
}

function CarregandoAba() {
  return (
    <div className="flex items-center justify-center py-16">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  );
}
