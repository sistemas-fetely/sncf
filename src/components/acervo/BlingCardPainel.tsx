import { useEstadoTela as __uet, resolverAcao as __ra, lerLista as __ll, escreverLista as __el } from "@/lib/navegacao";
import { useMemo as __useMemo, type SetStateAction as __SSA } from "react";
import { useEffect, useMemo, useState } from "react";
import { CodProduto } from "@/components/produto/CodProduto";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { numeroMedida } from "@/lib/acervo/numeroMedida";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  estimarRestanteMs,
  formatarDuracaoCurta,
  processados,
  somarLote,
  textoRestante,
  type ContadoresCriacao,
} from "@/lib/acervo/progressoCriacaoBling";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BotaoGuardado } from "@/components/acesso/BotaoGuardado";
import { ResolverNomeDialog } from "@/components/acervo/ResolverNomeDialog";
import { useAbaUrl } from "@/hooks/useAbaUrl";
import { AlertTriangle, ChevronDown, Eye, Hash, Loader2, Send } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const LEVA = 20;

export function lerColecoesUrl(v: string): string[] {
  return v
    ? v.split(",").map((x) => { try { return decodeURIComponent(x); } catch { return x; } }).filter(Boolean)
    : [];
}
export function gravarColecoesUrl(l: string[]): string {
  return l.map(encodeURIComponent).join(",");
}

/** Filtro multi-seleção de coleção (busca, "Todas", "Só esta"). */
export function FiltroColecao({
  colecoes, selecionadas, onChange,
}: { colecoes: [string, number][]; selecionadas: string[]; onChange: (n: string[]) => void }) {
  const [busca, setBusca] = useState("");
  const lista = colecoes.filter(([c]) => c.toLowerCase().includes(busca.trim().toLowerCase()));
  const rotulo =
    selecionadas.length === 0 ? "Todas as coleções" : selecionadas.length === 1 ? selecionadas[0] : `${selecionadas.length} coleções`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="w-[220px] justify-between font-normal">
          <span className="truncate">{rotulo}</span>
          <ChevronDown className="h-4 w-4 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <div className="mb-2 flex items-center gap-2">
          <Input placeholder="Buscar coleção…" value={busca} onChange={(e) => setBusca(e.target.value)} className="h-8" />
          <Button variant="ghost" size="sm" onClick={() => onChange([])}>Todas</Button>
        </div>
        <div className="max-h-64 overflow-auto">
          {lista.map(([c, n]) => {
            const marcada = selecionadas.includes(c);
            return (
              <div key={c} className="group flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted">
                <Checkbox
                  checked={marcada}
                  onCheckedChange={() => onChange(marcada ? selecionadas.filter((x) => x !== c) : [...selecionadas, c])}
                />
                <span className="flex-1 truncate text-sm">{c} ({n})</span>
                <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange([c])}>
                  Só esta
                </button>
              </div>
            );
          })}
          {lista.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">Nenhuma coleção encontrada.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface LinhaFila {
  cod_cadastro: string | null;
  sku: string;
  nome_comercial: string | null;
  nome_operacional: string | null;
  colecao: string | null;
  grupo: string | null;
  fase: string | null;
  ncm: string | null;
  cest: string | null;
  ean: string | null;
  peso_g: number | null;
  preco_varejo: number | null;
  eta: string | null;
  pedido_importacao: string | null;
  ncm_sugerido: string | null;
  ncm_sugerido_apoio: number | null;
  ncm_nf: string | null;
  ncm_nf_numero: string | null;
  ncm_sugerido_fonte: string | null;
  falta: string[] | null;
  situacao_nascimento: "A" | "I" | null;
  largura_cm: number | null;
  altura_cm: number | null;
  profundidade_cm: number | null;
  conflito_nome: string | null;
  avisos: string[] | null;
}

function rotuloFalta(f: string): string {
  if (f === "nome repetido" || f === "nome malformado" || f.includes(":")) return f.charAt(0).toUpperCase() + f.slice(1);
  return `Falta ${f}`;
}

function formatBRL(v: number | null): string {
  if (v === null || v === undefined) return "—";
  return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function med(v: number | null, casas?: number): string {
  if (v === null || v === undefined) return "—";
  if (casas === undefined) return String(v).replace(".", ",");
  return numeroMedida(v, casas) ?? String(v).replace(".", ",");
}

interface Previa {
  criar: { codigo: string; nome: string }[];
  recusados: { sku: string; motivo: string }[];
}

interface Final {
  criados: { sku: string; bling_id: string }[];
  falhas: { sku: string; status: number | null; corpo: string }[];
  recusados: { sku: string; motivo: string }[];
  tempoMs?: number;
}

interface ProgressoCriacao {
  total: number;
  lote: number;
  lotes: number;
  c: ContadoresCriacao;
  restanteMs: number | null;
}

interface NcmItem {
  sku: string;
  cod_cadastro: string | null;
  de: string | null;
  para: string;
  nf: string | null;
}

function ddmm(d: string | null): string | null {
  if (!d) return null;
  const [, m, dia] = d.slice(0, 10).split("-");
  return m && dia ? `${dia}/${m}` : null;
}

function levas<T>(arr: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += LEVA) out.push(arr.slice(i, i + LEVA));
  return out;
}

async function chamar(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke("criar-produto-bling", { body });
  if (error) {
    let msg = error.message;
    try {
      const ctx = (error as any).context;
      if (ctx && typeof ctx.json === "function") {
        const corpo = await ctx.json();
        if (corpo?.erro) msg = corpo.erro;
      }
    } catch { /* mantém a mensagem original */ }
    throw new Error(msg);
  }
  if (data?.ok !== true) throw new Error(data?.erro ?? "Falha sem detalhe na edge criar-produto-bling");
  return data;
}

export function BlingCardPainel() {
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [origem, setOrigem] = useState<string>("");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const [carregandoPrevia, setCarregandoPrevia] = useState(false);
  const [criando, setCriando] = useState(false);
  const [progresso, setProgresso] = useState<ProgressoCriacao | null>(null);
  useEffect(() => {
    if (!criando) return;
    const aviso = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [criando]);
  const [ncmDialog, setNcmDialog] = useState<{ skus: string[]; itens: NcmItem[] } | null>(null);
  const [ncmCarregando, setNcmCarregando] = useState(false);
  const [ncmAplicando, setNcmAplicando] = useState(false);

  const q = useQuery({
    queryKey: ["bling-card-fila"],
    queryFn: async (): Promise<LinhaFila[]> => {
      const { data, error } = await (supabase as any)
        .from("vw_bling_card_fila")
        .select("*")
        .order("eta", { ascending: true, nullsFirst: false })
        .order("cod_cadastro", { ascending: true });
      if (error) throw error;
      return (data ?? []) as LinhaFila[];
    },
  });

  const linhas = q.data ?? [];
  const [resolver, setResolver] = useState<LinhaFila[] | null>(null);

  // Filtro por coleção — vive na URL (?colecao=) para o link poder ser compartilhado.
  const [colecaoUrl, setColecaoUrl] = useAbaUrl("", undefined, "colecao");
  const colecaoFiltro = useMemo(() => lerColecoesUrl(colecaoUrl), [colecaoUrl]);
  const setColecaoFiltro = (l: string[]) => setColecaoUrl(gravarColecoesUrl(l));

  const colecoes = useMemo(() => {
    const cont = new Map<string, number>();
    for (const l of linhas) {
      const c = (l.colecao ?? "").trim();
      if (!c) continue;
      cont.set(c, (cont.get(c) ?? 0) + 1);
    }
    return [...cont.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR"));
  }, [linhas]);

  // Coleção escolhida deixou de existir na fila → volta para "Todas as coleções".
  useEffect(() => {
    if (!q.isSuccess) return;
    const validas = colecaoFiltro.filter((f) => colecoes.some(([c]) => c === f));
    if (validas.length !== colecaoFiltro.length) setColecaoUrl(gravarColecoesUrl(validas));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isSuccess, colecoes, colecaoUrl]);

  // A coleção filtra a base dos cartões de pendência e da tabela (combina com o filtro E).
  const porColecao = useMemo(
    () => (colecaoFiltro.length ? linhas.filter((l) => colecaoFiltro.includes((l.colecao ?? "").trim())) : linhas),
    [linhas, colecaoFiltro],
  );

  // Origem fiscal padrão do catálogo: mais frequente entre os ativos.
  const qOrigem = useQuery({
    queryKey: ["sncf-produtos-origem-padrao"],
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await (supabase as any)
        .from("sncf_produtos")
        .select("origem_fisc")
        .eq("fase", "ativo")
        .not("origem_fisc", "is", null)
        .limit(1000);
      if (error) throw error;
      const cont = new Map<string, number>();
      for (const r of (data ?? []) as any[]) {
        const o = String(r.origem_fisc);
        cont.set(o, (cont.get(o) ?? 0) + 1);
      }
      let melhor: string | null = null;
      let melhorN = -1;
      for (const [o, n] of cont) {
        if (n > melhorN) {
          melhor = o;
          melhorN = n;
        }
      }
      return melhor;
    },
    staleTime: 10 * 60 * 1000,
  });

  useEffect(() => {
    if (qOrigem.data) setOrigem((prev) => (prev === "" ? qOrigem.data! : prev));
  }, [qOrigem.data]);

  const abrirResolver = (l: LinhaFila) => {
    const trecho = (l.conflito_nome ?? "").match(/SNCF:\s*([^;|]*)/i)?.[1] ?? "";
    const cods: string[] = trecho.match(/[A-Za-z0-9-]+/g) ?? [];
    const outras = linhas.filter((x) => x.sku !== l.sku && x.cod_cadastro && cods.includes(x.cod_cadastro));
    setResolver([l, ...outras]);
  };
  const [__n_filtro, __s_filtro] = __uet({ filtro: "todos" }, { prefixo: "bc" });
  const filtro: string = __n_filtro.filtro as string;
  const setFiltro = (v: __SSA<string>) => { const x = __ra(v, filtro); __s_filtro({ filtro: x } as never); };

  const cartoes = useMemo(() => {
    const out: { chave: string; rotulo: string; qtd: number; tom?: "erro" | "aviso" | "ok" }[] = [];
    out.push({ chave: "todos", rotulo: "Todos", qtd: porColecao.length });
    const nProntos = porColecao.filter((l) => (l.falta ?? []).length === 0).length;
    if (nProntos > 0) out.push({ chave: "prontos", rotulo: "Prontos", qtd: nProntos, tom: "ok" });
    const cont = new Map<string, number>();
    for (const l of porColecao) for (const f of l.falta ?? []) cont.set(f, (cont.get(f) ?? 0) + 1);
    for (const [f, n] of cont) out.push({ chave: `falta:${f}`, rotulo: rotuloFalta(f), qtd: n, tom: "erro" });
    const nAviso = porColecao.filter((l) => (l.avisos ?? []).length > 0).length;
    if (nAviso > 0) out.push({ chave: "aviso", rotulo: "Com aviso", qtd: nAviso, tom: "aviso" });
    return out;
  }, [porColecao]);

  const filtradas = useMemo(() => {
    if (filtro === "todos") return porColecao;
    if (filtro === "prontos") return porColecao.filter((l) => (l.falta ?? []).length === 0);
    if (filtro === "aviso") return porColecao.filter((l) => (l.avisos ?? []).length > 0);
    if (filtro.startsWith("falta:")) {
      const f = filtro.slice(6);
      return porColecao.filter((l) => (l.falta ?? []).includes(f));
    }
    return porColecao;
  }, [porColecao, filtro]);

  const prontos = useMemo(() => filtradas.filter((l) => (l.falta ?? []).length === 0), [filtradas]);

  // Apenas as linhas visíveis (coleção + cartão) que estão selecionadas — Prévia/Criar respeitam o filtro.
  const selecionadasVisiveis = useMemo(
    () => filtradas.filter((l) => selecionados.includes(l.sku)),
    [filtradas, selecionados],
  );

  // Candidatos ao NCM da NF: sem NCM no cadastro e sugestão vinda de NF de entrada.
  const ncmNfCandidatos = useMemo(
    () => filtradas.filter((l) => !l.ncm && (l.ncm_sugerido_fonte ?? "").startsWith("NF")),
    [filtradas],
  );

  function mudouSelecao(fn: (prev: string[]) => string[]) {
    setPrevia(null);
    setFinal(null);
    setSelecionados(fn);
  }

  function alternar(sku: string) {
    mudouSelecao((prev) => (prev.includes(sku) ? prev.filter((s) => s !== sku) : [...prev, sku]));
  }

  const todosProntosMarcados = prontos.length > 0 && prontos.every((l) => selecionados.includes(l.sku));

  async function fazerPrevia() {
    setCarregandoPrevia(true);
    setFinal(null);
    try {
      const acc: Previa = { criar: [], recusados: [] };
      for (const leva of levas(selecionadasVisiveis.map((l) => l.sku))) {
        const d = await chamar({ skus: leva, executar: false });
        acc.criar.push(...((d.criar ?? []) as Previa["criar"]));
        acc.recusados.push(...((d.recusados ?? []) as Previa["recusados"]));
      }
      setPrevia(acc);
      toast.success(`Prévia: ${acc.criar.length} a criar · ${acc.recusados.length} recusado(s)`);
    } catch (e) {
      setPrevia(null);
      toast.error(formatError(e));
    } finally {
      setCarregandoPrevia(false);
    }
  }

  async function criar() {
    if (!previa || !origem) return;
    const skus = previa.criar.map((c) => c.codigo);
    const lotes = levas(skus);
    setCriando(true);
    const acc: Final = { criados: [], falhas: [], recusados: [] };
    setFinal(null);
    const inicio = Date.now();
    let c: ContadoresCriacao = { criados: 0, recusados: 0, erros: 0 };
    let restanteMs: number | null = null;
    try {
      for (let i = 0; i < lotes.length; i++) {
        setProgresso({ total: skus.length, lote: i + 1, lotes: lotes.length, c, restanteMs });
        const d = await chamar({ skus: lotes[i], executar: true, origem_fiscal: origem });
        acc.criados.push(...(d.criados ?? []));
        acc.falhas.push(...(d.falhas ?? []));
        acc.recusados.push(...(d.recusados ?? []));
        c = somarLote(c, d);
        restanteMs = estimarRestanteMs(Date.now() - inicio, processados(c), skus.length);
        setProgresso({ total: skus.length, lote: i + 1, lotes: lotes.length, c, restanteMs });
      }
      acc.tempoMs = Date.now() - inicio;
      setFinal(acc);
      setPrevia(null);
      setSelecionados([]);
      if (acc.falhas.length > 0) toast.error(`${acc.criados.length} criado(s) · ${acc.falhas.length} falha(s)`);
      else toast.success(`${acc.criados.length} card(s) criado(s) no Bling`);
    } catch (e) {
      acc.tempoMs = Date.now() - inicio;
      setFinal(acc);
      toast.error(formatError(e));
    } finally {
      setCriando(false);
      setProgresso(null);
      void q.refetch();
    }
  }

  const podeCriar = !!previa && previa.criar.length > 0 && !!origem && !criando;

  async function abrirNcm() {
    if (ncmNfCandidatos.length === 0) return;
    const skus = ncmNfCandidatos.map((l) => l.sku);
    setNcmCarregando(true);
    try {
      const { data, error } = await (supabase as any).rpc("fn_produto_aplicar_ncm_nf", {
        p_skus: skus,
        p_dry_run: true,
      });
      if (error) throw error;
      setNcmDialog({ skus, itens: ((data as any)?.itens ?? []) as NcmItem[] });
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setNcmCarregando(false);
    }
  }

  async function aplicarNcm() {
    if (!ncmDialog) return;
    const { skus, itens } = ncmDialog;
    setNcmAplicando(true);
    try {
      const { data, error } = await (supabase as any).rpc("fn_produto_aplicar_ncm_nf", {
        p_skus: skus,
        p_dry_run: false,
      });
      if (error) throw error;
      const aplicados = Number((data as any)?.aplicados ?? 0);
      toast.success(`${aplicados} NCM(s) gravados`);
      setNcmDialog(null);
      const cods = itens.map((i) => i.cod_cadastro).filter((c): c is string => !!c);
      // O FOP recebe o NCM de forma assíncrona — confere depois de ~4 s.
      setTimeout(() => {
        void (async () => {
          try {
            await (supabase as any).rpc("fn_fop_campo_conferir");
            if (cods.length > 0) {
              const { data: envios, error: e2 } = await (supabase as any)
                .from("fop_campo_envio")
                .select("cod_cadastro, situacao, resposta")
                .in("cod_cadastro", cods)
                .order("enviado_em", { ascending: false });
              if (e2) throw e2;
              const erros = ((envios ?? []) as any[]).filter((r) => r.situacao === "erro");
              if (erros.length > 0) {
                toast.error(`FOP: ${erros.length} envio(s) com erro — ${erros[0].resposta ?? "sem detalhe"}`);
              }
            }
          } catch (e) {
            toast.error(formatError(e));
          }
          void q.refetch();
        })();
      }, 4000);
    } catch (e) {
      toast.error(formatError(e));
    } finally {
      setNcmAplicando(false);
    }
  }


  return (
    <Card>
      <CardHeader className="pb-3 space-y-1">
        <CardTitle className="text-base">Criar card no Bling</CardTitle>
        <p className="text-sm text-muted-foreground">
          Produtos em trânsito ou operacionais (Fase SNCF) que ainda não têm card no Bling. A situação do card segue a fase
          comercial: ativo e pré-venda nascem Ativos; registrado e inativo nascem Inativos. Sem NCM não cria.
        </p>
        {!q.isLoading && !q.isError && linhas.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {cartoes.map((c) => {
              const ativo = filtro === c.chave;
              const cor =
                c.tom === "erro" ? "text-destructive" : c.tom === "aviso" ? "text-warning" : c.tom === "ok" ? "text-success" : "";
              return (
                <button
                  key={c.chave}
                  type="button"
                  onClick={() => setFiltro(ativo || c.chave === "todos" ? "todos" : c.chave)}
                  className={`rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50 ${
                    ativo ? "border-primary ring-1 ring-primary bg-primary/5" : "border-border"
                  }`}
                >
                  <div className={`text-xl font-semibold tabular-nums ${cor}`}>{c.qtd}</div>
                  <div className="text-[11px] text-muted-foreground">{c.rotulo}</div>
                </button>
              );
            })}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isError && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Não foi possível carregar a fila</AlertTitle>
            <AlertDescription className="text-xs">{formatError(q.error)}</AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <p className="text-xs font-medium">Coleção</p>
            <FiltroColecao colecoes={colecoes} selecionadas={colecaoFiltro} onChange={setColecaoFiltro} />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium">Origem fiscal *</p>
            <Select value={origem} onValueChange={setOrigem}>
              <SelectTrigger className="w-[340px]">
                <SelectValue placeholder="Escolha a origem fiscal" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="2">2 — Estrangeira, adquirida no mercado interno</SelectItem>
                <SelectItem value="1">1 — Estrangeira, importação direta</SelectItem>
                <SelectItem value="0">0 — Nacional</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              Padrão do catálogo: {qOrigem.data ?? "—"} (a Fetely compra de importadora). Mude só se o contador indicar.
            </p>
            {origem && qOrigem.data && origem !== qOrigem.data && (
              <p className="text-[11px] text-warning">
                A origem fiscal do cadastro é a do FOP; para mudar, corrija pela planilha.
              </p>
            )}
          </div>
          <Badge variant="outline">{selecionadasVisiveis.length} selecionado(s)</Badge>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            disabled={selecionadasVisiveis.length === 0 || carregandoPrevia || criando}
            onClick={() => void fazerPrevia()}
          >
            {carregandoPrevia ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
            Prévia
          </Button>
          <BotaoGuardado
            slug="acao.produto_corrigir_externo"
            rotuloAcao="Criar card no Bling"
            size="sm"
            className="gap-2"
            disabled={!podeCriar}
            onClick={() => void criar()}
          >
            {criando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Criar {previa?.criar.length ?? 0} card(s)
          </BotaoGuardado>
          <BotaoGuardado
            slug="acao.produto_ncm_definir"
            rotuloAcao="Aplicar NCM da NF"
            size="sm"
            className="gap-2"
            disabled={ncmNfCandidatos.length === 0 || ncmCarregando || ncmAplicando}
            onClick={() => void abrirNcm()}
          >
            {ncmCarregando || ncmAplicando ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Hash className="h-3.5 w-3.5" />
            )}
            Aplicar NCM da NF ({ncmNfCandidatos.length})
          </BotaoGuardado>
          {previa && !origem && <span className="text-xs text-warning">Escolha a origem fiscal para criar.</span>}
        </div>

        {progresso && (
          <div className="rounded-md border p-3 space-y-2 text-xs" data-testid="progresso-criacao-bling">
            <p className="font-medium">
              Criando no Bling… {processados(progresso.c)} de {progresso.total} · lote {progresso.lote} de{" "}
              {progresso.lotes} · faltam {textoRestante(progresso.restanteMs)}
            </p>
            <Progress value={progresso.total ? (processados(progresso.c) / progresso.total) * 100 : 0} />
            <p className="text-muted-foreground">
              <span className="text-success">✓ {progresso.c.criados} criado(s)</span> · {progresso.c.recusados}{" "}
              recusado(s) · <span className="text-destructive">✗ {progresso.c.erros} erro(s)</span>
            </p>
          </div>
        )}

        {previa && (
          <div className="rounded-md border p-3 space-y-2 text-xs">
            <p className="font-medium">
              Prévia: {previa.criar.length} a criar · {previa.recusados.length} recusado(s)
            </p>
            {previa.criar.length > 0 && (
              <div className="max-h-40 overflow-auto space-y-0.5">
                {previa.criar.map((c) => (
                  <div key={c.codigo} className="flex gap-2">
                    <span className="font-mono shrink-0">{c.codigo}</span>
                    <span className="text-muted-foreground truncate">{c.nome}</span>
                  </div>
                ))}
              </div>
            )}
            {previa.recusados.length > 0 && (
              <div className="max-h-40 overflow-auto space-y-0.5 text-destructive">
                {previa.recusados.map((r) => (
                  <div key={r.sku} className="flex gap-2">
                    <CodProduto chave={r.sku} variant="completo" className="shrink-0" />
                    <span>{r.motivo}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {final && (
          <div className="rounded-md border p-3 space-y-2 text-xs relative">
            <Button variant="ghost" size="sm" className="absolute right-1 top-1 h-6 px-2 text-xs" onClick={() => setFinal(null)}>
              Fechar
            </Button>
            <p className="font-medium">
              Resultado: {final.criados.length} criado(s) · {final.falhas.length} falha(s)
              {final.recusados.length > 0 ? ` · ${final.recusados.length} recusado(s)` : ""}
              {final.tempoMs !== undefined ? ` · tempo total ${formatarDuracaoCurta(final.tempoMs).replace("~", "")}` : ""}
            </p>
            {final.falhas.map((f) => (
              <div key={f.sku} className="text-destructive break-words">
                <CodProduto chave={f.sku} variant="completo" /> ({f.status ?? "—"}): {f.corpo}
              </div>
            ))}
            {final.recusados.map((r) => (
              <div key={r.sku} className="text-destructive">
                <CodProduto chave={r.sku} variant="completo" />: {r.motivo}
              </div>
            ))}
          </div>
        )}

        {q.isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando a fila…
          </div>
        ) : linhas.length === 0 && !q.isError ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Todos os produtos em trânsito ou operacionais têm card no Bling.</p>
        ) : (
          <>
            <div className="rounded-md border max-h-[calc(100vh-22rem)] overflow-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={todosProntosMarcados}
                        disabled={prontos.length === 0}
                        onCheckedChange={() =>
                          mudouSelecao(() => (todosProntosMarcados ? [] : prontos.map((l) => l.sku)))
                        }
                        aria-label="Selecionar todos os prontos"
                      />
                    </TableHead>
                    <TableHead>Código</TableHead>
                    <TableHead>Nome no Bling</TableHead>
                    <TableHead>Grupo</TableHead>
                    <TableHead>Nasce como</TableHead>
                    <TableHead>Chegada</TableHead>
                    <TableHead>EAN</TableHead>
                    <TableHead>NCM</TableHead>
                    <TableHead>CEST</TableHead>
                    <TableHead className="text-right">Peso</TableHead>
                    <TableHead>Medidas</TableHead>
                    <TableHead className="text-right">Preço</TableHead>
                    <TableHead>Pendências</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtradas.map((l) => {
                    const falta = l.falta ?? [];
                    const avisos = l.avisos ?? [];
                    const vazio = "bg-destructive/10";
                    const pronto = falta.length === 0;
                    return (
                      <TableRow key={l.sku}>
                        <TableCell>
                          <Checkbox
                            checked={selecionados.includes(l.sku)}
                            disabled={!pronto}
                            onCheckedChange={() => alternar(l.sku)}
                            aria-label={`Selecionar ${l.sku}`}
                          />
                        </TableCell>
                        <TableCell>
                          <CodProduto variant="completo" chave={l.sku} />
                        </TableCell>
                        <TableCell>
                          <div className="text-sm">{l.nome_operacional ?? "—"}</div>
                          {l.nome_comercial && (
                            <div className="text-[11px] text-muted-foreground">{l.nome_comercial}</div>
                          )}
                          {l.conflito_nome && (
                            <div className="text-[11px] text-destructive">igual a: {l.conflito_nome}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">{l.grupo ?? "—"}</TableCell>
                        <TableCell>
                          {l.situacao_nascimento ? (
                            <Badge variant="outline" className="text-[10px]">
                              {l.situacao_nascimento === "I" ? "Inativo" : "Ativo"}
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {ddmm(l.eta) ?? "—"}
                          {l.pedido_importacao && (
                            <div className="text-[11px] text-muted-foreground">{l.pedido_importacao}</div>
                          )}
                        </TableCell>
                        <TableCell className={`font-mono text-xs ${l.ean ? "" : vazio}`}>{l.ean ?? "—"}</TableCell>
                        <TableCell className={`text-xs ${l.ncm ? "" : vazio}`}>
                          {l.ncm ? (
                            <span className="font-mono">{l.ncm}</span>
                          ) : l.ncm_sugerido ? (
                            <div className="space-y-0.5">
                              <Badge
                                variant="outline"
                                className={
                                  (l.ncm_sugerido_fonte ?? "").startsWith("NF")
                                    ? "text-[10px] border-success/60 text-success"
                                    : "text-[10px] border-warning/60 text-warning"
                                }
                              >
                                sugerido {l.ncm_sugerido}
                              </Badge>
                              {(l.ncm_sugerido_fonte ?? "").startsWith("NF") ? (
                                <div className="text-[10px] text-success">da {l.ncm_sugerido_fonte}</div>
                              ) : (
                                <div className="text-[10px] text-muted-foreground">
                                  padrão do grupo ({l.ncm_sugerido_apoio ?? 0})
                                </div>
                              )}
                            </div>
                          ) : (
                            <Badge variant="destructive" className="text-[10px]">falta NCM</Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{l.cest ?? "—"}</TableCell>
                        <TableCell className={`text-right text-xs tabular-nums ${l.peso_g ? "" : vazio}`}>
                          {l.peso_g ? `${med(l.peso_g, 1)} g` : "—"}
                        </TableCell>
                        <TableCell className="text-xs tabular-nums whitespace-nowrap">
                          {med(l.largura_cm)} × {med(l.altura_cm)} × {med(l.profundidade_cm)} cm
                        </TableCell>
                        <TableCell className={`text-right text-xs tabular-nums ${l.preco_varejo ? "" : vazio}`}>
                          {formatBRL(l.preco_varejo)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {pronto && (
                              <Badge variant="outline" className="text-[10px] border-success/60 text-success">pronto</Badge>
                            )}
                            {falta.map((f) => (
                              <Badge key={f} variant="destructive" className="text-[10px]">{f}</Badge>
                            ))}
                            {falta.includes("nome repetido") && (
                              <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => abrirResolver(l)}>
                                Resolver
                              </Button>
                            )}
                            {avisos.map((a) => (
                              <Badge key={a} variant="outline" className="text-[10px] border-warning/60 text-warning">{a}</Badge>
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>
      <ResolverNomeDialog
        aberto={!!resolver}
        onFechar={() => setResolver(null)}
        linhas={resolver ?? []}
        onResolvido={() => void q.refetch()}
      />
      <AlertDialog
        open={!!ncmDialog}
        onOpenChange={(v) => {
          if (!v && !ncmAplicando) setNcmDialog(null);
        }}
      >
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Aplicar NCM da NF de entrada</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-sm text-muted-foreground">
                O NCM faturado na NF de entrada será gravado no cadastro (SNCF e FOP). Decisão fiscal: confirme com o
                contador em caso de dúvida.
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-60 overflow-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Código</TableHead>
                  <TableHead className="text-xs">NCM</TableHead>
                  <TableHead className="text-xs">NF</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(ncmDialog?.itens ?? []).map((i) => (
                  <TableRow key={i.sku}>
                    <TableCell><CodProduto chave={i.sku} variant="completo" /></TableCell>
                    <TableCell className="font-mono text-xs">{i.para}</TableCell>
                    <TableCell className="text-xs">{i.nf ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ncmAplicando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={ncmAplicando || (ncmDialog?.itens.length ?? 0) === 0}
              onClick={(e) => {
                e.preventDefault();
                void aplicarNcm();
              }}
            >
              {ncmAplicando && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Aplicar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
