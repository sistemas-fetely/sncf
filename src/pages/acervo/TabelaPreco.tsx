import { MultiSelectFilter } from "@/components/shared/MultiSelectFilter";
import { lerFiltroProduto } from "@/lib/produto/filtrosMultiplos";
// Tabela de Preço — VISÃO OPERACIONAL, leitura pura.
// Mostra o preço vigente em cada canal; o preço é definido no FOP.
// Canais vêm de fop_preco_canal_parametro (ativo, ordem, rotulo, percentual);
// os valores vêm prontos do jsonb `canais` de vw_preco_canal (chave = slug); `canais_base` marca a reserva no varejo.
// Alertas: rótulo e severidade de preco_regra_validacao; nada fixo no código.
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useEstadoTela, useFocoAoVoltar, useRestaurarScroll, montarFrom, resolverAcao, escreverLista } from "@/lib/navegacao";
import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Download, Loader2, RefreshCw, Search, Tags,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { ProdutoAbas } from "@/components/produto/ProdutoAbas";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RodapePaginacao, DEFAULT_PAGE_SIZE, type PageSizeOption } from "@/components/tabela/RodapePaginacao";
import { useListaPaginada, exportarLista, numeroAgregado, gruposAgregado, type ParamsLista, type FiltroLista } from "@/lib/lista/useListaPaginada";
import { toast } from "sonner";
import { formatError } from "@/lib/format-error";
import { HistoricoPrecoTab } from "@/components/acervo/HistoricoPrecoTab";

/** Linha da view vw_preco_canal (1 por produto). */
interface LinhaPreco {
  cod_cadastro: string | null;
  sku: string;
  nome_comercial: string | null;
  colecao: string | null;
  grupo: string | null;
  cor_nome: string | null;
  fase_sncf: string | null;
  preco_custo: number | null;
  preco_atacado: number | null;
  preco_varejo: number | null;
  preco_site: number | null;
  canais: Record<string, number | null> | null;
  canais_base: Record<string, "site" | "varejo" | "varejo_reserva" | null> | null;
  ml_anuncios_ativos: number | null;
  ml_anuncios_fora_faixa: number | null;
  alertas: string[] | null;
  qtd_alertas: number | null;
  tem_critico: string | boolean | null;
  atualizado_em: string | null;
}

interface Canal {
  slug: string;
  rotulo: string;
  percentual: number | null;
  base: string | null;
  ordem: number | null;
}

const ROTULO_FASE: Record<string, string> = {
  previsto: "Previsto", em_transito: "Em trânsito", operacional: "Operacional", descontinuado: "Descontinuado",
};
const rotuloFase = (f: string | null | undefined) => (f ? ROTULO_FASE[f] ?? f : null);
const fmtPct = (p: number | null | undefined) =>
  typeof p === "number" ? `${p > 0 ? "+" : ""}${p.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : "";

interface Regra {
  slug: string;
  nome: string;
  descricao: string | null;
  severidade: string | null;
  ordem: number | null;
}


type ColunaOrdem = "cod_cadastro" | "nome_comercial" | "preco_varejo" | "preco_atacado";

const fmtBRL = (v: number | null | undefined) =>
  typeof v === "number" && v !== 0
    ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : null;

function csvCelula(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function hojeIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const Travessao = () => <span className="text-muted-foreground">—</span>;

export default function TabelaPreco() {
  const [params, setParams] = useSearchParams();
  const aba = params.get("aba") ?? "tabela";
  const mudarAba = useCallback(
    (v: string) => {
      setParams((prev) => {
        const prox = new URLSearchParams(prev);
        if (v === "tabela") prox.delete("aba");
        else prox.set("aba", v);
        return prox;
      }, { replace: true });
    },
    [setParams],
  );
  const location = useLocation();
  // TELA-LEMBRA-ONDE-EU-ESTAVA: filtros, ordem e página na URL.
  const [nav, setNav] = useEstadoTela(
    { busca: "", colecao: "todas", grupo: "todos", fase: "todas", alerta: "todos", ordem: "", pagina: 1 },
    { replaceKeys: ["busca"] },
  );
  const busca = nav.busca;
  const setBusca = (v: string) => setNav({ busca: v });
  const colecao = nav.colecao;
  const setColecao = (v: string[]) => setNav({ colecao: v.length ? escreverLista(v) : "todas" });
  const grupo = nav.grupo;
  const setGrupo = (v: string[]) => setNav({ grupo: v.length ? escreverLista(v) : "todos" });
  const fase = nav.fase;
  const setFase = (v: string[]) => setNav({ fase: v.length ? escreverLista(v) : "todas" });
  /** "todos" | "com_alerta" | "criticos" | slug de uma regra */
  const alerta = nav.alerta;
  const setAlerta = (v: string) => setNav({ alerta: v });
  type OrdemTP = { coluna: ColunaOrdem; dir: "asc" | "desc" } | null;
  const ordem = useMemo<OrdemTP>(() => {
    const [coluna, dir] = nav.ordem.split(":");
    return coluna && (dir === "asc" || dir === "desc") ? { coluna: coluna as ColunaOrdem, dir } : null;
  }, [nav.ordem]);
  const setOrdem = (v: SetStateAction<OrdemTP>) => {
    const o = resolverAcao(v, ordem);
    setNav({ ordem: o ? `${o.coluna}:${o.dir}` : "" });
  };
  const pagina = nav.pagina;
  const setPagina = (v: number) => setNav({ pagina: v });
  const [tamanho, setTamanho] = useState<PageSizeOption>(DEFAULT_PAGE_SIZE);

  const canaisQ = useQuery({
    queryKey: ["preco-canais"],
    queryFn: async (): Promise<Canal[]> => {
      const { data, error } = await (supabase as unknown as SupabaseClient)
        .from("fop_preco_canal_parametro")
        .select("slug, rotulo, percentual, base, ordem")
        .eq("ativo", true)
        .order("ordem", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Canal[];
    },
  });

  const regrasQ = useQuery({
    queryKey: ["preco-regras"],
    queryFn: async (): Promise<Regra[]> => {
      const { data, error } = await (supabase as unknown as SupabaseClient)
        .from("preco_regra_validacao")
        .select("slug, nome, descricao, severidade, ordem")
        .eq("ativo", true)
        .order("ordem", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Regra[];
    },
  });

  const canais = useMemo(() => canaisQ.data ?? [], [canaisQ.data]);
  const regras = useMemo(() => regrasQ.data ?? [], [regrasQ.data]);
  const regraPorSlug = useMemo(() => new Map(regras.map(r => [r.slug, r])), [regras]);
  const ehCritico = useCallback((l: LinhaPreco) => (l.alertas ?? []).some(slug => regraPorSlug.get(slug)?.severidade === "critico"), [regraPorSlug]);
  const selecaoProduto = { colecao: lerFiltroProduto(colecao), grupo: lerFiltroProduto(grupo), fase_sncf: lerFiltroProduto(fase) };
  const filtros: FiltroLista[] = Object.entries(selecaoProduto).flatMap(([c, v]) => v.length ? [{ c, op: "in" as const, v }] : []);
  if (alerta === "com_alerta") filtros.push({ c: "qtd_alertas", op: "gt", v: 0 });
  else if (alerta !== "todos") filtros.push({ c: "alertas", op: "contains", v: [alerta] });
  const ignorarAlerta = ["qtd_alertas", "tem_critico", "alertas"];
  const listaParams: ParamsLista = {
    relacao: "vw_preco_canal", busca, filtros, pagina, tamanho,
    ordem: [{ c: "tem_critico", dir: "desc" }, { c: ordem?.coluna ?? "cod_cadastro", dir: ordem?.dir ?? "asc" }, { c: "sku", dir: "asc" }],
    facetas: ["alertas"],
    agregados: [
      { id: "total", fn: "count", ignorar: ignorarAlerta },
      { id: "comAlerta", fn: "count", ignorar: ignorarAlerta, onde: [{ c: "qtd_alertas", op: "gt", v: 0 }] },
      ...["preco_zero", "sem_custo", "ml_fora_faixa"].map(slug => ({ id: slug, fn: "count" as const, ignorar: ignorarAlerta, onde: [{ c: "alertas", op: "contains" as const, v: [slug] }] })),
      ...["colecao", "grupo", "fase_sncf"].map(c => ({ id: c, fn: "count" as const, por: [c], ignorar: [c] })),
    ],
  };
  const listaQ = useListaPaginada<LinhaPreco>(listaParams);
  const ag = listaQ.data?.agregados;
  const contadores = { total: numeroAgregado(ag, "total"), comAlerta: numeroAgregado(ag, "comAlerta") };
  const chipsRegra = ["preco_zero", "sem_custo", "ml_fora_faixa"];
  const opcoesDimensao = (c: string) => gruposAgregado(ag, c).filter(g => g[c] != null).map(g => ({ valor: String(g[c]), rotulo: c === "fase_sncf" ? rotuloFase(String(g[c]))! : String(g[c]), contagem: Number(g.valor ?? 0) })).sort((a,b) => a.rotulo.localeCompare(b.rotulo, "pt-BR"));

  const primeiraRender = useRef(true);
  useEffect(() => {
    if (primeiraRender.current) { primeiraRender.current = false; return; }
    setPagina(1);
  }, [busca, colecao, grupo, fase, alerta, tamanho]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalPaginas = Math.max(1, Math.ceil((listaQ.data?.total ?? 0) / tamanho));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const naPagina = listaQ.data?.linhas ?? [];
  useFocoAoVoltar({ pronto: !listaQ.isLoading, idsVisiveis: naPagina.map((l) => l.cod_cadastro ?? l.sku) });
  useRestaurarScroll(null, !listaQ.isLoading);

  function ordenar(coluna: ColunaOrdem) {
    setOrdem((o) =>
      o?.coluna === coluna
        ? (o.dir === "asc" ? { coluna, dir: "desc" } : null)
        : { coluna, dir: "asc" },
    );
  }

  function Seta({ coluna }: { coluna: ColunaOrdem }) {
    if (ordem?.coluna !== coluna) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
    return ordem.dir === "asc"
      ? <ArrowUp className="ml-1 inline h-3 w-3" />
      : <ArrowDown className="ml-1 inline h-3 w-3" />;
  }

  async function exportarCsv() {
    try {
    const recorte = await exportarLista<LinhaPreco>(listaParams);
    const cabecalho = [
      "Código", "SKU", "Nome comercial", "Coleção", "Cor", "Fase SNCF", "Custo", "Atacado", "Varejo", "Site",
      ...canais.map((c) => `${c.rotulo} (${fmtPct(c.percentual)})`),
      "Anúncios ML", "Anúncios ML fora das faixas", "Alertas",
    ];
    const corpo = recorte.map((l) => {
      const nomesAlertas = (l.alertas ?? []).map((s) => regraPorSlug.get(s)?.nome ?? s).join(";");
      return [
        l.cod_cadastro, l.sku, l.nome_comercial, l.colecao, l.cor_nome, rotuloFase(l.fase_sncf),
        l.preco_custo, l.preco_atacado, l.preco_varejo, l.preco_site,
        ...canais.map((c) => l.canais?.[c.slug] ?? ""),
        l.ml_anuncios_ativos, l.ml_anuncios_fora_faixa,
        nomesAlertas,
      ].map(csvCelula).join(";");
    }).join("\n");
    const conteudo = "\uFEFF" + cabecalho.map(csvCelula).join(";") + "\n" + corpo;
    const blob = new Blob([conteudo], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tabela-preco-canais-${hojeIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    } catch (error) { toast.error(formatError(error)); }
  }

  const erro = listaQ.error ?? canaisQ.error ?? regrasQ.error;

  return (
    <TooltipProvider delayDuration={200}>
      <PageShell>
        <PageHeader
          titulo="Tabela de Preço"
          icone={Tags}
          estado="Preço vigente em cada canal. O preço é definido pelo time comercial no FOP."
          acoes={aba === "tabela" ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => { void exportarCsv(); }} disabled={!listaQ.data?.total}>
                <Download className="mr-2 h-4 w-4" />
                Exportar CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { void listaQ.refetch(); }}
                disabled={listaQ.isFetching}
              >
                {listaQ.isFetching
                  ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  : <RefreshCw className="mr-2 h-4 w-4" />}
                Atualizar
              </Button>
            </div>
          ) : undefined}
        />

        <ProdutoAbas />

        <Tabs value={aba} onValueChange={mudarAba} className="space-y-4">
          <TabsList>
            <TabsTrigger value="tabela">Tabela</TabsTrigger>
            <TabsTrigger value="historico">Histórico</TabsTrigger>
          </TabsList>

          <TabsContent value="tabela" className="space-y-4">
        {erro && (
          <Card className="border-destructive/50">
            <CardContent className="py-4 text-sm text-destructive">
              {(erro as Error).message}
            </CardContent>
          </Card>
        )}

        {/* Resumo clicável: total, com alerta, críticos e uma pílula por regra com ocorrência. */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={alerta === "todos" ? "default" : "outline"}
            size="sm"
            onClick={() => setAlerta("todos")}
          >
            Total <span className="ml-1.5 tabular-nums">{contadores.total}</span>
          </Button>
          <Button
            variant={alerta === "com_alerta" ? "default" : "outline"}
            size="sm"
            onClick={() => setAlerta("com_alerta")}
          >
            Com alerta <span className="ml-1.5 tabular-nums">{contadores.comAlerta}</span>
          </Button>
          {chipsRegra.map((slug) => {
            const r = regraPorSlug.get(slug);
            const crit = r?.severidade === "critico";
            return (
              <Button
                key={slug}
                variant={alerta === slug ? "default" : "outline"}
                size="sm"
                onClick={() => setAlerta(slug)}
                className={alerta === slug ? undefined : crit ? "border-destructive/40 text-destructive" : "border-warning/40 text-warning"}
              >
                {r?.nome ?? slug} <span className="ml-1.5 tabular-nums">{numeroAgregado(ag, slug)}</span>
              </Button>
            );
          })}
        </div>

        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[260px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por código, SKU, nome, coleção ou cor…"
              className="pl-8"
            />
          </div>
          <MultiSelectFilter label="Todas as coleções" plural="coleções" opcoes={opcoesDimensao("colecao")} selecionados={selecaoProduto.colecao} onChange={setColecao} className="w-[190px] h-10" />
          <MultiSelectFilter label="Todos os grupos" plural="grupos" opcoes={opcoesDimensao("grupo")} selecionados={selecaoProduto.grupo} onChange={setGrupo} className="w-[180px] h-10" />
          <MultiSelectFilter label="Todas as fases" plural="fases" opcoes={opcoesDimensao("fase_sncf")} selecionados={selecaoProduto.fase_sncf} onChange={setFase} className="w-[160px] h-10" />
          <Select value={alerta} onValueChange={setAlerta}>
            <SelectTrigger className="w-[230px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos os produtos</SelectItem>
              <SelectItem value="com_alerta">Só com alerta</SelectItem>
              {regras.map((r) => <SelectItem key={r.slug} value={r.slug}>{r.nome}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <Card>
          <CardContent className="p-0">
            <div className="overflow-auto max-h-[calc(100vh-18rem)]">
              <Table containerClassName="overflow-visible">
                <TableHeader className="sticky top-0 z-10">
                  <TableRow>
                    <TableHead className="cursor-pointer select-none whitespace-nowrap" onClick={() => ordenar("cod_cadastro")}>
                      Código<Seta coluna="cod_cadastro" />
                    </TableHead>
                    <TableHead className="whitespace-nowrap">SKU</TableHead>
                    <TableHead className="cursor-pointer select-none" onClick={() => ordenar("nome_comercial")}>
                      Nome comercial<Seta coluna="nome_comercial" />
                    </TableHead>
                    <TableHead className="whitespace-nowrap">Coleção</TableHead>
                    <TableHead className="whitespace-nowrap">Cor</TableHead>
                    <TableHead className="whitespace-nowrap">Fase SNCF</TableHead>
                    <TableHead className="whitespace-nowrap text-right">Custo</TableHead>
                    <TableHead className="cursor-pointer select-none whitespace-nowrap text-right" onClick={() => ordenar("preco_atacado")}>
                      Atacado<Seta coluna="preco_atacado" />
                    </TableHead>
                    <TableHead className="cursor-pointer select-none whitespace-nowrap text-right" onClick={() => ordenar("preco_varejo")}>
                      Varejo<Seta coluna="preco_varejo" />
                    </TableHead>
                    <TableHead className="whitespace-nowrap text-right">Site</TableHead>
                    {canais.map((c) => (
                      <TableHead key={c.slug} className="whitespace-nowrap text-right">
                        <div>{c.rotulo}</div>
                        <div className="text-[10px] font-normal text-muted-foreground">
                          {fmtPct(c.percentual)}{c.base ? ` sobre ${c.base}${c.base === "site" ? " · reserva: varejo" : ""}` : ""}
                        </div>
                      </TableHead>
                    ))}
                    <TableHead className="whitespace-nowrap">Anúncios ML</TableHead>
                    <TableHead>Alertas</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listaQ.isLoading && (
                    <TableRow>
                      <TableCell colSpan={14 + canais.length} className="py-10 text-center text-muted-foreground">
                        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
                        Carregando tabela…
                      </TableCell>
                    </TableRow>
                  )}
                  {!listaQ.isLoading && naPagina.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={14 + canais.length} className="py-10 text-center text-muted-foreground">
                        Nenhum produto neste recorte.
                      </TableCell>
                    </TableRow>
                  )}
                  {naPagina.map((l) => {
                    const critico = ehCritico(l);
                    return (
                      <TableRow
                        key={l.sku}
                        data-foco-id={l.cod_cadastro ?? l.sku}
                        className={cn(critico && "border-l-2 border-l-destructive bg-destructive/5")}
                      >
                        <TableCell className="whitespace-nowrap">
                          {l.cod_cadastro ? (
                            <Link
                              to={`/vendas/produto/ficha/${encodeURIComponent(l.cod_cadastro)}`}
                              state={{ from: montarFrom(location.pathname, location.search, l.cod_cadastro), fromLabel: "Tabela de preço" }}
                              className="font-medium tracking-tight underline-offset-2 hover:underline"
                            >
                              {l.cod_cadastro}
                            </Link>
                          ) : <Travessao />}
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{l.sku}</TableCell>
                        <TableCell className="min-w-[260px] text-sm">{l.nome_comercial ?? <Travessao />}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{l.colecao ?? <Travessao />}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{l.cor_nome ?? <Travessao />}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{rotuloFase(l.fase_sncf) ?? <Travessao />}</TableCell>
                        {[l.preco_custo, l.preco_atacado, l.preco_varejo, l.preco_site].map((v, k) => (
                          <TableCell key={k} className="whitespace-nowrap text-right tabular-nums">{fmtBRL(v) ?? <Travessao />}</TableCell>
                        ))}
                        {canais.map((c) => {
                          const v = l.canais?.[c.slug] ?? null;
                          const reserva = l.canais_base?.[c.slug] === "varejo_reserva";
                          return (
                            <TableCell key={c.slug} className={cn("whitespace-nowrap text-right tabular-nums", reserva && "bg-warning/10")}>
                              {fmtBRL(typeof v === "number" ? v : null) ?? <Travessao />}
                              {reserva && <div className="text-[10px] font-normal text-warning-strong">reserva: varejo</div>}
                            </TableCell>
                          );
                        })}
                        <TableCell className="whitespace-nowrap text-sm">
                          <span className="tabular-nums">{l.ml_anuncios_ativos ?? 0}</span>
                          {(l.ml_anuncios_fora_faixa ?? 0) > 0 && (
                            <span className="ml-2 font-medium text-warning">{l.ml_anuncios_fora_faixa} fora das faixas</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {(l.alertas ?? []).length === 0 ? <Travessao /> : (
                            <div className="flex flex-nowrap items-center gap-1">
                              {(l.alertas ?? []).map((slug) => {
                                const r = regraPorSlug.get(slug);
                                const crit = r?.severidade === "critico";
                                return (
                                  <Tooltip key={slug}>
                                    <TooltipTrigger asChild>
                                      <Badge
                                        variant="outline"
                                        className={cn(
                                          "cursor-default whitespace-nowrap px-1.5 py-0 text-[11px] font-normal leading-5",
                                          crit
                                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                                            : "border-warning/40 bg-warning/10 text-warning",
                                        )}
                                      >
                                        {crit && <AlertTriangle className="mr-1 h-3 w-3" />}
                                        {r?.nome ?? slug}
                                      </Badge>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-xs">
                                      {r?.descricao ?? "Regra não encontrada em preco_regra_validacao."}
                                    </TooltipContent>
                                  </Tooltip>
                                );
                              })}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <RodapePaginacao
              total={listaQ.data?.total ?? 0}
              pagina={paginaAtual}
              tamanhoPagina={tamanho}
              tela="tabela_preco"
              onPagina={setPagina}
              onTamanhoPagina={(n) => setTamanho(n as PageSizeOption)}
            />
          </CardContent>
        </Card>

          </TabsContent>

          <TabsContent value="historico">
            <HistoricoPrecoTab />
          </TabsContent>
        </Tabs>
      </PageShell>
    </TooltipProvider>
  );
}
