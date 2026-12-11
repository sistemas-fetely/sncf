import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { Loader2, Upload, Check, Search, Unlink, Home } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useEstadoTela } from "@/lib/navegacao";
import { formatBRL } from "@/lib/format-currency";
import { formatError as erroMsg } from "@/lib/format-error";
import { Indicador } from "@/components/shared/Indicador";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { corrigirAreaDaAba, lerRelatorioLalamove, separarNovas, type RelatorioLido } from "@/lib/logistica/relatorioLalamove";
import { ratearPorPeso } from "@/lib/logistica/rateioCorrida";
import { mesInicialCorridas } from "@/lib/logistica/mesCorridas";

const sb = supabase as any;
const fimMes = (m: string) => { const [a, n] = m.split("-").map(Number); return new Date(Date.UTC(a, n, 1)).toISOString().slice(0, 10); };
const dataHora = (s: string | null) => (s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const CLASSES: Record<string, { l: string; c: string }> = {
  pedido: { l: "Pedido", c: "border-success/40 bg-success/10 text-success" },
  interna: { l: "Interna", c: "border-transparent bg-muted text-muted-foreground" },
  a_classificar: { l: "A classificar", c: "border-warning/40 bg-warning/10 text-warning" },
};

type Finalidade = "entrega" | "troca";
interface Candidato { pedido_id: string; id_externo: string; valor_liquido: number | null; ja_vinculado: boolean; na_mesa?: boolean; finalidade_sugerida?: Finalidade; finalidade_motivo?: string }
interface ResultadoVinculo { despachados?: number; entregues?: number; datas_corrigidas?: number; trocas?: number; avisos?: string[] }
function avisarVinculo(r: ResultadoVinculo, base: string) {
  const partes = [base];
  if (r.despachados) partes.push(`${r.despachados} despachado(s)`);
  if (r.entregues) partes.push(`${r.entregues} entregue(s)`);
  if (r.datas_corrigidas) partes.push("datas ajustadas");
  if (r.trocas) partes.push(`${r.trocas} troca(s)`);
  toast.success(partes.join(" · "));
  if (r.avisos?.length) toast.warning(r.avisos.join("\n"));
}
interface Sugestao { corrida_id: string; sugestao: "pedido" | "a_classificar" | "sem_candidato"; motivo: string; candidatos: Candidato[] }
interface Corrida {
  id: string; codigo_externo: string; status: string; criada_em: string; veiculo: string | null; distancia_km: number | null;
  valor_total: number; destino_endereco: string | null; destino_cep: string | null; classificacao: string;
  vinculos: { pedido_id: string; valor_rateado: number; finalidade: Finalidade; pedidos: { id_externo: string } | null }[];
}

export function CorridasLalamove({ transportadoraId }: { transportadoraId?: string } = {}) {
  const qc = useQueryClient();
  const [nav, setNav] = useEstadoTela({ mes: "", classe: "" }, { prefixo: "lala" });
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [escolher, setEscolher] = useState<Corrida | null>(null);
  const [importar, setImportar] = useState(false);

  const transp = useQuery({
    queryKey: ["lalamove", "transportadora", transportadoraId ?? "automatica"],
    enabled: !transportadoraId,
    queryFn: async () => {
      const { data, error } = await sb.from("transportadora_perfil").select("transportadora_id").eq("modo_custo", "relatorio_corridas").limit(1).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Nenhuma transportadora cadastrada com custo por relatório de corridas.");
      return data.transportadora_id as string;
    },
  });
  const tid = transportadoraId ?? transp.data;
  const ultima = useQuery({
    queryKey: ["lalamove", "ultima-corrida", tid],
    enabled: !!tid,
    queryFn: async (): Promise<{ criada_em: string | null }> => {
      const { data, error } = await sb.from("transportadora_corrida").select("criada_em")
        .eq("transportadora_id", tid).order("criada_em", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return { criada_em: data?.criada_em ?? null };
    },
  });
  const mes = nav.mes || (ultima.data ? mesInicialCorridas(ultima.data.criada_em) : "");
  const ini = mes ? `${mes}-01` : "";

  const corridas = useQuery({
    queryKey: ["lalamove", "corridas", tid, mes],
    enabled: !!tid && !!mes,
    queryFn: async (): Promise<Corrida[]> => {
      const { data, error } = await sb.from("transportadora_corrida")
        .select("id, codigo_externo, status, criada_em, veiculo, distancia_km, valor_total, destino_endereco, destino_cep, classificacao, vinculos:transportadora_corrida_pedido(pedido_id, valor_rateado, finalidade, pedidos(id_externo))")
        .eq("transportadora_id", tid).gte("criada_em", `${ini}T00:00:00-03:00`).lt("criada_em", `${fimMes(mes)}T00:00:00-03:00`)
        .order("criada_em", { ascending: false }).limit(2000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const sugestoes = useQuery({
    queryKey: ["lalamove", "sugestoes", tid],
    enabled: !!tid,
    queryFn: async (): Promise<Record<string, Sugestao>> => {
      const { data, error } = await sb.rpc("fn_corrida_sugestoes", { p_importacao_id: null });
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((s: Sugestao) => [s.corrida_id, s]));
    },
  });
  const km = useQuery({
    queryKey: ["lalamove", "custo-km", tid, mes],
    enabled: !!tid && !!mes,
    queryFn: async () => {
      const { data, error } = await sb.from("vw_corrida_custo_km").select("*").eq("transportadora_id", tid).eq("mes", ini);
      if (error) throw error;
      return (data ?? []) as { veiculo: string; corridas: number; km_total: number; custo_total: number; custo_km: number | null; prioridade_paga: number }[];
    },
  });
  const faixas = useQuery({
    queryKey: ["lalamove", "custo-faixa", tid, mes],
    enabled: !!tid && !!mes,
    queryFn: async () => {
      const { data, error } = await sb.from("vw_corrida_custo_faixa").select("*").eq("transportadora_id", tid).eq("mes", ini).order("faixa");
      if (error) throw error;
      return (data ?? []) as { faixa: string; preco_tabela: number | null; custo_estimado_tabela: number | null; corridas: number; custo_medio: number; km_medio: number | null; frete_cobrado_medio: number | null; diferenca: number | null }[];
    },
  });

  const lista = useMemo(() => (corridas.data ?? []).filter((c) => !nav.classe || c.classificacao === nav.classe), [corridas.data, nav.classe]);
  const totais = useMemo(() => (km.data ?? []).reduce((a, r) => ({ custo: a.custo + Number(r.custo_total), n: a.n + Number(r.corridas), km: a.km + Number(r.km_total ?? 0) }), { custo: 0, n: 0, km: 0 }), [km.data]);
  const unicas = lista.filter((c) => c.vinculos.length === 0 && c.classificacao === "a_classificar" && sugestoes.data?.[c.id]?.sugestao === "pedido" && sugestoes.data[c.id].candidatos.length === 1);

  const atualizar = () => qc.invalidateQueries({ queryKey: ["lalamove"] });
  async function vincular(c: Corrida, pedidos: string[], classificacao: string, origem: "auto" | "manual", finalidade?: Finalidade) {
    const criterio = classificacao !== "pedido" ? "unico" : pedidos.length === 1 ? "unico" : "valor_pedido";
    const { data, error } = await sb.rpc("fn_corrida_vincular", { p_corrida_id: c.id, p_pedidos: pedidos, p_criterio: criterio, p_classificacao: classificacao, p_origem: origem, p_finalidade: finalidade ?? null });
    if (error) throw error;
    return data as ResultadoVinculo | null;
  }
  async function acao(c: Corrida, fn: () => Promise<unknown>, ok: string) {
    setOcupado(c.id);
    try {
      const r = await fn();
      if (r && typeof r === "object" && "despachados" in r) avisarVinculo(r as ResultadoVinculo, ok);
      else toast.success(ok);
    } catch (e) { toast.error(erroMsg(e)); } finally { setOcupado(null); await atualizar(); }
  }
  async function aceitarTodas() {
    setOcupado("lote");
    let feitas = 0;
    const soma: Required<ResultadoVinculo> = { despachados: 0, entregues: 0, datas_corrigidas: 0, trocas: 0, avisos: [] };
    const somar = (r: ResultadoVinculo | null) => { if (!r) return; soma.despachados += r.despachados ?? 0; soma.entregues += r.entregues ?? 0; soma.datas_corrigidas += r.datas_corrigidas ?? 0; soma.trocas += r.trocas ?? 0; soma.avisos.push(...(r.avisos ?? [])); };
    try {
      for (const c of unicas) { somar(await vincular(c, [sugestoes.data![c.id].candidatos[0].pedido_id], "pedido", "auto")); feitas++; }
      avisarVinculo(soma, `${feitas} corrida(s) vinculada(s)`);
    } catch (e) {
      toast.error(`Parou depois de ${feitas}: ${erroMsg(e)}`);
      if (soma.avisos.length) toast.warning(soma.avisos.join("\n"));
    } finally { setOcupado(null); await atualizar(); }
  }

  if (transp.error || ultima.error) return <p className="text-sm text-destructive">{erroMsg(transp.error ?? ultima.error)}</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">Mês
          <Input type="month" value={mes} disabled={!mes} onChange={(e) => e.target.value && setNav({ mes: e.target.value })} className="h-8 w-40" />
        </label>
        <div className="flex gap-1">
          {[["", "Todas"], ["a_classificar", "A classificar"], ["pedido", "Pedido"], ["interna", "Interna"]].map(([v, l]) => (
            <Button key={v} size="sm" variant={nav.classe === v ? "default" : "outline"} className="h-8" onClick={() => setNav({ classe: v })}>{l}</Button>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" className="h-8" disabled={!unicas.length || !!ocupado} onClick={aceitarTodas}>
            {ocupado === "lote" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1.5 h-3.5 w-3.5" />}
            Aceitar todas as sugestões únicas ({unicas.length})
          </Button>
          <Button size="sm" className="h-8" disabled={!tid} onClick={() => setImportar(true)}><Upload className="mr-1.5 h-3.5 w-3.5" />Importar relatório</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Indicador titulo="Custo do mês" valor={km.isLoading ? "—" : formatBRL(totais.custo)} subtexto="corridas concluídas" />
        <Indicador titulo="Corridas" valor={km.isLoading ? "—" : totais.n} subtexto={totais.km ? `${totais.km.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km` : undefined} />
        <div className="rounded-lg border bg-card p-3 min-w-0 lg:col-span-2">
          <div className="text-xs text-muted-foreground">R$/km por veículo</div>
          {km.error ? <p className="text-xs text-destructive">{erroMsg(km.error)}</p> : (km.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">—</p> : (
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
              {km.data!.map((r) => <span key={r.veiculo}>{r.veiculo}: <b>{r.custo_km != null ? formatBRL(Number(r.custo_km)) : "—"}</b> <span className="text-xs text-muted-foreground">· {r.corridas}{Number(r.prioridade_paga) > 0 ? ` · prioridade ${formatBRL(Number(r.prioridade_paga))}` : ""}</span></span>)}
            </div>
          )}
        </div>
      </div>

      <section className="rounded-lg border bg-card">
        <div className="border-b px-3 py-2 text-sm font-medium">Custo por faixa da tabela Frete Fetely</div>
        {faixas.error ? <p className="p-3 text-xs text-destructive">{erroMsg(faixas.error)}</p> : (faixas.data ?? []).length === 0 ? (
          <p className="p-3 text-xs text-muted-foreground">Sem corridas vinculadas a pedido neste mês.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left">
              <th>Anel</th><th className="!text-right">Corridas</th><th className="!text-right">Custo real médio</th><th className="!text-right">Custo estimado</th><th className="!text-right">Preço ao cliente</th><th className="!text-right">Km médio</th><th className="!text-right">Frete cobrado médio</th><th className="!text-right">Diferença</th>
            </tr></thead>
            <tbody>{faixas.data!.map((f) => (
              <tr key={f.faixa + f.preco_tabela} className="border-t tabular-nums [&>td]:px-3 [&>td]:py-1.5">
                <td>{f.faixa}</td><td className="text-right">{f.corridas}</td><td className="text-right">{formatBRL(Number(f.custo_medio))}</td>
                <td className={`text-right ${f.custo_estimado_tabela != null && Number(f.custo_medio) > Number(f.custo_estimado_tabela) ? "text-destructive" : ""}`}>{f.custo_estimado_tabela != null ? formatBRL(Number(f.custo_estimado_tabela)) : "—"}</td>
                <td className="text-right">{f.preco_tabela != null ? formatBRL(Number(f.preco_tabela)) : "—"}</td>
                <td className="text-right">{f.km_medio != null ? Number(f.km_medio).toLocaleString("pt-BR") : "—"}</td>
                <td className="text-right">{f.frete_cobrado_medio != null ? formatBRL(Number(f.frete_cobrado_medio)) : "—"}</td>
                <td className={`text-right ${Number(f.diferenca) < 0 ? "text-destructive" : "text-success"}`}>{f.diferenca != null ? formatBRL(Number(f.diferenca)) : "—"}</td>
              </tr>))}</tbody>
          </table>
        )}
      </section>

      <section className="rounded-lg border bg-card">
        {corridas.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          : corridas.error ? <p className="p-3 text-sm text-destructive">{erroMsg(corridas.error)}</p>
          : lista.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">Nenhuma corrida neste mês. Importe o relatório da Lalamove.</p>
          : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left">
                <th>Data</th><th>Código</th><th>Veículo</th><th className="!text-right">Km</th><th className="!text-right">Custo</th><th>Destino</th><th>Pedido / sugestão</th><th></th>
              </tr></thead>
              <tbody>
                {lista.map((c) => {
                  const s = sugestoes.data?.[c.id];
                  const cls = CLASSES[c.classificacao];
                  return (
                    <tr key={c.id} data-foco-id={c.id} className="border-t align-top [&>td]:px-3 [&>td]:py-1.5">
                      <td className="whitespace-nowrap tabular-nums">{dataHora(c.criada_em)}</td>
                      <td className="font-mono text-xs">#{c.codigo_externo}{c.status === "cancelada" && <Badge variant="outline" className="ml-1 text-[10px]">cancelada</Badge>}</td>
                      <td>{c.veiculo ?? "—"}</td>
                      <td className="text-right tabular-nums">{c.distancia_km != null ? Number(c.distancia_km).toLocaleString("pt-BR") : "—"}</td>
                      <td className="text-right tabular-nums">{formatBRL(Number(c.valor_total))}</td>
                      <td className="max-w-[260px] truncate text-xs" title={c.destino_endereco ?? ""}>{c.destino_endereco ?? "—"}</td>
                      <td className="text-xs">
                        <Badge variant="outline" className={cls?.c}>{cls?.l ?? c.classificacao}</Badge>
                        {c.vinculos.length > 0 ? (
                          <div className="mt-0.5">{c.vinculos.map((v) => <div key={v.pedido_id}>{v.pedidos?.id_externo ?? v.pedido_id}{v.finalidade === "troca" && <Badge variant="outline" className="ml-1 text-[10px]">Troca</Badge>} · {formatBRL(Number(v.valor_rateado))}</div>)}</div>
                        ) : s && c.classificacao === "a_classificar" ? (
                          <div className="mt-0.5 text-muted-foreground">
                            {s.candidatos.length > 0 && <span className="text-foreground">{s.candidatos.map((k, i) => <span key={k.pedido_id}>{i > 0 && " + "}{k.id_externo}{k.finalidade_sugerida === "troca" && <span title={k.finalidade_motivo}> (troca)</span>}{k.na_mesa && <span className="text-[10px] text-muted-foreground"> (parado no Despacho)</span>}</span>)} · </span>}{s.motivo}
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {ocupado === c.id ? <Loader2 className="ml-auto h-4 w-4 animate-spin" /> : c.vinculos.length > 0 || c.classificacao === "interna" ? (
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => acao(c, async () => {
                            const { error } = await sb.rpc("fn_corrida_desvincular", { p_corrida_id: c.id }); if (error) throw error;
                          }, "Corrida desvinculada")}><Unlink className="mr-1 h-3.5 w-3.5" />Desvincular</Button>
                        ) : (
                          <div className="flex justify-end gap-1">
                            {s?.sugestao === "pedido" && s.candidatos.length > 0 && (
                              <Button size="sm" variant="outline" className="h-7" onClick={() => acao(c, () => vincular(c, s.candidatos.map((k) => k.pedido_id), "pedido", "auto"), "Sugestão aceita")}>
                                <Check className="mr-1 h-3.5 w-3.5" />Aceitar</Button>
                            )}
                            <Button size="sm" variant="ghost" className="h-7" onClick={() => setEscolher(c)}><Search className="mr-1 h-3.5 w-3.5" />Pedido</Button>
                            <Button size="sm" variant="ghost" className="h-7" onClick={() => acao(c, () => vincular(c, [], "interna", "manual"), "Marcada como interna")}><Home className="mr-1 h-3.5 w-3.5" />Interna</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {escolher && <EscolherPedidos corrida={escolher} onClose={() => setEscolher(null)}
        onConfirmar={(ids, finalidade) => { const c = escolher; setEscolher(null); return acao(c, () => vincular(c, ids, "pedido", "manual", finalidade), "Corrida vinculada"); }} />}
      {importar && tid && <ImportarRelatorio transportadoraId={tid} onClose={() => setImportar(false)} onImportado={atualizar} />}
    </div>
  );
}

export function EscolherPedidos({ corrida, onClose, onConfirmar }: { corrida: Corrida; onClose: () => void; onConfirmar: (ids: string[], finalidade: Finalidade) => void }) {
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<{ id: string; id_externo: string; valor_liquido: number | null }[]>([]);
  const [escolha, setEscolha] = useState<{ pedidoId: string; finalidade: Finalidade } | null>(null);
  const primeiroId = sel[0]?.id;
  const sugerida = useQuery({
    queryKey: ["lalamove", "finalidade-sugerida", corrida.id, primeiroId],
    enabled: !!primeiroId,
    queryFn: async (): Promise<{ finalidade: Finalidade; motivo: string }> => {
      const { data, error } = await sb.rpc("fn_corrida_finalidade_sugerida", { p_pedido_id: primeiroId, p_corrida_id: corrida.id });
      if (error) throw error;
      if (!data || !["entrega", "troca"].includes(data.finalidade)) throw new Error("Finalidade sugerida não retornada pelo banco.");
      return data;
    },
  });
  const finalidade = escolha && escolha.pedidoId === primeiroId ? escolha.finalidade : sugerida.data?.finalidade;
  const q = useQuery({
    queryKey: ["lalamove", "busca-pedido", busca],
    enabled: busca.trim().length >= 2,
    queryFn: async () => {
      const { data, error } = await sb.from("pedidos").select("id, id_externo, valor_liquido, estagio, cliente_nome_snapshot")
        .ilike("id_externo", `%${busca.trim()}%`).is("cancelado_em", null).order("recebido_em", { ascending: false }).limit(10);
      if (error) throw error;
      return data ?? [];
    },
  });
  const valores = ratearPorPeso(Number(corrida.valor_total), sel.map((s) => (sel.length > 1 ? Number(s.valor_liquido ?? 0) : 1)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Vincular corrida #{corrida.codigo_externo}</DialogTitle>
          <DialogDescription>{formatBRL(Number(corrida.valor_total))} · {corrida.destino_endereco ?? "sem destino"}. Mais de um pedido: rateio pelo valor do pedido.</DialogDescription>
        </DialogHeader>
        <Input autoFocus placeholder="Buscar pedido (ex.: VD-0196)" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {q.error && <p className="text-xs text-destructive">{erroMsg(q.error)}</p>}
        <div className="max-h-48 space-y-1 overflow-y-auto">
          {(q.data ?? []).map((p: any) => (
            <button key={p.id} type="button" disabled={sel.some((s) => s.id === p.id)} onClick={() => setSel((v) => [...v, p])}
              className="flex w-full justify-between rounded border px-2 py-1 text-left text-sm hover:bg-muted disabled:opacity-50">
              <span>{p.id_externo} <span className="text-xs text-muted-foreground">{p.cliente_nome_snapshot ?? ""} · {p.estagio}</span></span>
              <span className="tabular-nums">{formatBRL(Number(p.valor_liquido ?? 0))}</span>
            </button>
          ))}
        </div>
        {sel.length > 0 && (
          <div className="rounded border p-2 text-sm">
            {sel.map((s, i) => (
              <div key={s.id} className="flex justify-between">
                <button type="button" className="text-left hover:line-through" onClick={() => setSel((v) => v.filter((x) => x.id !== s.id))}>{s.id_externo}</button>
                <span className="tabular-nums">{formatBRL(valores[i])}</span>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-1.5">
          <div className="flex gap-2" role="group" aria-label="Finalidade do vínculo">
            {([["entrega", "Entrega"], ["troca", "Troca/reenvio"]] as const).map(([valor, rotulo]) => (
              <Button key={valor} type="button" size="sm" variant={finalidade === valor ? "default" : "outline"}
                aria-pressed={finalidade === valor} disabled={!primeiroId}
                onClick={() => setEscolha({ pedidoId: primeiroId!, finalidade: valor })}>{rotulo}</Button>
            ))}
          </div>
          {sugerida.isFetching && <p className="text-xs text-muted-foreground">Consultando finalidade sugerida…</p>}
          {sugerida.error && <p className="text-xs text-destructive">{erroMsg(sugerida.error)}</p>}
          {sugerida.data && <p className="text-xs text-muted-foreground">{sugerida.data.motivo}</p>}
          <p className="text-xs text-muted-foreground">Troca: só soma custo ao pedido, não muda datas de despacho/entrega.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!sel.length || !finalidade} onClick={() => onConfirmar(sel.map((s) => s.id), finalidade!)}>Vincular</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportarRelatorio({ transportadoraId, onClose, onImportado }: { transportadoraId: string; onClose: () => void; onImportado: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [arquivo, setArquivo] = useState<string>("");
  const [lido, setLido] = useState<RelatorioLido | null>(null);
  const [contagem, setContagem] = useState<{ novas: number; existentes: number } | null>(null);
  const [etapa, setEtapa] = useState<"escolher" | "lendo" | "pronto" | "gravando">("escolher");

  async function ler(f: File) {
    setEtapa("lendo"); setArquivo(f.name); setLido(null); setContagem(null);
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true });
      const nome = wb.SheetNames.find((n) => /brazil/i.test(n)) ?? wb.SheetNames[0];
      const linhas = XLSX.utils.sheet_to_json<any[]>(corrigirAreaDaAba(wb.Sheets[nome]), { header: 1, raw: true, defval: null });
      const r = lerRelatorioLalamove(linhas);
      setLido(r);
      const codigos = r.corridas.map((c) => c.codigo_externo);
      const existentes: string[] = [];
      for (let i = 0; i < codigos.length; i += 200) {
        const { data, error } = await sb.from("transportadora_corrida").select("codigo_externo").eq("transportadora_id", transportadoraId).in("codigo_externo", codigos.slice(i, i + 200));
        if (error) throw error;
        existentes.push(...(data ?? []).map((d: any) => d.codigo_externo));
      }
      setContagem(separarNovas(r.corridas, existentes));
      setEtapa("pronto");
    } catch (e) {
      toast.error(`Não consegui ler o arquivo: ${erroMsg(e)}`);
      setEtapa("escolher");
    }
  }
  async function gravar() {
    if (!lido) return;
    setEtapa("gravando");
    try {
      const { data, error } = await sb.rpc("fn_corrida_importar", {
        p_transportadora_id: transportadoraId, p_arquivo: arquivo,
        p_periodo_ini: lido.periodo?.ini ?? null, p_periodo_fim: lido.periodo?.fim ?? null, p_linhas: lido.corridas,
      });
      if (error) throw error;
      toast.success(`Importado: ${data.novas} nova(s), ${data.existentes} já existente(s)`);
      onImportado();
      onClose();
    } catch (e) {
      toast.error(erroMsg(e));
      setEtapa("pronto");
    }
  }
  const bloqueio = lido && (lido.erros.length > 0 || lido.corridas.length === 0);
  return (
    <Dialog open onOpenChange={(o) => !o && etapa !== "gravando" && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Importar relatório da Lalamove</DialogTitle>
          <DialogDescription>Arquivo .xlsx como vem do app (aba Brazil). Nada é gravado antes de você confirmar.</DialogDescription>
        </DialogHeader>
        <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" aria-label="Arquivo do relatório"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = ""; }} />
        <Button variant="outline" onClick={() => input.current?.click()} disabled={etapa === "lendo" || etapa === "gravando"}>
          {etapa === "lendo" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
          {arquivo || "Escolher arquivo"}
        </Button>
        {lido && (
          <div className="space-y-1 text-sm">
            <p>Período: <b>{lido.periodo ? `${lido.periodo.ini.split("-").reverse().join("/")} a ${lido.periodo.fim.split("-").reverse().join("/")}` : "—"}</b></p>
            <p>{lido.corridas.length} corrida(s) no arquivo{contagem && <> · <b className="text-success">{contagem.novas} nova(s)</b> · {contagem.existentes} já existente(s)</>}</p>
            {lido.ignoradas.length > 0 && <p className="text-xs text-muted-foreground">{lido.ignoradas.length} linha(s) ignorada(s): {lido.ignoradas.slice(0, 5).map((i) => `${i.linha} (${i.motivo})`).join(", ")}{lido.ignoradas.length > 5 ? "…" : ""}</p>}
            {lido.erros.map((e) => <p key={e} className="text-xs text-destructive">{e}</p>)}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={etapa === "gravando"}>Cancelar</Button>
          <Button onClick={gravar} disabled={etapa !== "pronto" || !!bloqueio}>
            {etapa === "gravando" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Gravar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
