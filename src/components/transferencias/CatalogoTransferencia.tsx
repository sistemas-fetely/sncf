import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { buscarTodos } from "@/lib/supabaseLotes";
import { useEstadoTela, lerLista, escreverLista, lerOrdemKD, escreverOrdemKD } from "@/lib/navegacao";
import { aplicarLote, motivoTetoIndisponivel, type ItemTransferencia, type LinhaLote, type RegraLote } from "@/lib/transferencias/catalogoLote";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CodProduto } from "@/components/produto/CodProduto";
import { FiltroMultiSelect } from "@/components/financeiro/FiltroMultiSelect";
import { CabecalhoOrdenavel, LINHA_CABECALHO_COLADO } from "@/components/tabela/CabecalhoOrdenavel";
import { opcoesFacetadas } from "@/lib/transferencias/opcoesFacetadas";
import { formatError } from "@/lib/format-error";

const ORIGEM = "XPM-SC";
const SEM = "__sem__";

interface LinhaCatalogo extends LinhaLote {
  cod_cadastro: string | null; nome: string; ean: string | null;
  colecao: string | null; familia: string | null; grupo: string | null;
  classe: string | null; classe_rotulo: string | null; disp_destino: number | null;
}

const colunas: [string, string][] = [
  ["cod_cadastro", "Código"], ["nome", "Produto"], ["colecao", "Coleção"], ["classe", "Classe"], ["inner_kits", "Inner"],
  ["disp_origem", "Disponível XPM-SC"], ["disp_destino", "Disponível destino"], ["ja", "Já na transferência"], ["qtd", "Qtd"],
];
const TEXTO = new Set(["cod_cadastro", "nome", "colecao", "classe"]);

function useCatalogo(destino: string) {
  const base = useQuery({
    queryKey: ["transferencia-catalogo-base"],
    queryFn: async () => {
      const [prods, classes, reguas, origem] = await Promise.all([
        buscarTodos<{ sku: string; cod_cadastro: string | null; nome_completo: string | null; nome_comercial: string | null; ean: string | null; colecao: string | null; familia: string | null; grupo: string | null }>(
          () => supabase.from("sncf_produtos").select("sku, cod_cadastro, nome_completo, nome_comercial, ean, colecao, familia, grupo").eq("ativo", true) as never, ["sku"]),
        buscarTodos<{ sku: string; inner_kits: number | null; classe: string | null }>(() => supabase.from("vw_reposicao_classe_sku").select("sku, inner_kits, classe") as never, ["sku"]),
        supabase.from("reposicao_regua").select("classe, rotulo").eq("ativo", true),
        buscarTodos<{ sku: string; disponivel: number | null }>(() => supabase.from("vw_estoque_centro").select("sku, disponivel").eq("centro", ORIGEM) as never, ["sku"]),
      ]);
      if (reguas.error) throw reguas.error;
      return { prods, classes, rotulos: new Map((reguas.data ?? []).map((r) => [r.classe, r.rotulo])), origem };
    },
  });
  const dest = useQuery({
    queryKey: ["transferencia-catalogo-destino", destino],
    enabled: !!destino,
    queryFn: async () => {
      const disp = await buscarTodos<{ sku: string; disponivel: number | null }>(() => supabase.from("vw_estoque_centro").select("sku, disponivel").eq("centro", destino) as never, ["sku"]);
      const regua = destino === "SITE-SP"
        ? await buscarTodos<{ sku: string; teto: number | null; disp_sp: number | null; em_transito: number | null }>(() => supabase.from("vw_reposicao_sp").select("sku, teto, disp_sp, em_transito") as never, ["sku"])
        : [];
      return { disp, regua };
    },
  });
  const linhas = useMemo<LinhaCatalogo[]>(() => {
    if (!base.data) return [];
    const cls = new Map(base.data.classes.map((c) => [c.sku, c]));
    const ori = new Map(base.data.origem.map((o) => [o.sku, Number(o.disponivel ?? 0)]));
    const dsp = destino && dest.data ? new Map(dest.data.disp.map((o) => [o.sku, Number(o.disponivel ?? 0)])) : null;
    const reg = new Map((dest.data?.regua ?? []).map((r) => [r.sku, r]));
    return base.data.prods.map((p) => {
      const c = cls.get(p.sku); const r = destino === "SITE-SP" ? reg.get(p.sku) : undefined;
      return {
        sku: p.sku, cod_cadastro: p.cod_cadastro, nome: p.nome_comercial || p.nome_completo || p.sku, ean: p.ean,
        colecao: p.colecao, familia: p.familia, grupo: p.grupo, classe: c?.classe ?? null,
        classe_rotulo: c?.classe ? base.data!.rotulos.get(c.classe) ?? c.classe : null,
        inner_kits: c?.inner_kits ?? null, disp_origem: ori.get(p.sku) ?? 0,
        disp_destino: dsp ? dsp.get(p.sku) ?? 0 : null,
        teto: r?.teto ?? null, disp_destino_regua: r?.disp_sp ?? null, em_transito: r?.em_transito ?? null,
      };
    });
  }, [base.data, dest.data, destino]);
  return { linhas, carregando: base.isLoading || dest.isLoading, erro: base.error ?? dest.error };
}

export function CatalogoTransferencia({ destino, fisica, itensAtuais, onAdicionar }: {
  destino: string; fisica: boolean; itensAtuais: ItemTransferencia[]; onAdicionar: (itens: ItemTransferencia[]) => void;
}) {
  const { linhas, carregando, erro } = useCatalogo(destino);
  const [nav, setNav] = useEstadoTela({ busca: "", colecoes: "", familias: "", grupos: "", classes: "", saldo: true, ordem: "nenhum", agrupar: false }, { prefixo: "cat", replaceKeys: ["busca"] });
  const [qtds, setQtds] = useState<Record<string, number>>({});
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [regra, setRegra] = useState<RegraLote["tipo"]>("fixa");
  const [x, setX] = useState(1);
  const ja = useMemo(() => new Map(itensAtuais.filter((i) => i.sku).map((i) => [i.sku, Number(i.quantidade) || 0])), [itensAtuais]);
  const ordem = lerOrdemKD(nav.ordem);

  const filtradas = useMemo(() => {
    const t = nav.busca.trim().toLocaleLowerCase("pt-BR");
    const f = (campo: "colecao" | "familia" | "grupo" | "classe", lista: string) => { const s = lerLista(lista); return (l: LinhaCatalogo) => !s.length || s.includes(l[campo] || SEM); };
    const fs = [f("colecao", nav.colecoes), f("familia", nav.familias), f("grupo", nav.grupos), f("classe", nav.classes)];
    let r = linhas.filter((l) => (!nav.saldo || (l.disp_origem ?? 0) > 0) && fs.every((g) => g(l))
      && (!t || [l.cod_cadastro, l.sku, l.nome, l.ean].some((v) => v?.toLocaleLowerCase("pt-BR").includes(t))));
    if (ordem) {
      const val = (l: LinhaCatalogo): string | number => ordem.key === "ja" ? ja.get(l.sku) ?? 0 : ordem.key === "qtd" ? qtds[l.sku] ?? 0 : ordem.key === "classe" ? l.classe_rotulo ?? "" : ((l as never)[ordem.key] ?? (TEXTO.has(ordem.key) ? "" : -1));
      r = [...r].sort((a, b) => { const va = val(a), vb = val(b); const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "pt-BR"); return ordem.dir === "asc" ? c : -c; });
    }
    return r;
  }, [linhas, nav, ordem, ja, qtds]);

  const alvo = marcados.size ? filtradas.filter((l) => marcados.has(l.sku)) : filtradas;
  const motivoTeto = motivoTetoIndisponivel(destino, alvo);
  const grupos = useMemo(() => {
    if (!nav.agrupar) return [{ nome: "", produtos: filtradas }];
    const m = new Map<string, LinhaCatalogo[]>();
    for (const l of filtradas) { const k = l.colecao || "Sem coleção"; m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m].sort(([a], [b]) => a.localeCompare(b, "pt-BR")).map(([nome, produtos]) => ({ nome, produtos }));
  }, [filtradas, nav.agrupar]);

  const comQtd = linhas.filter((l) => (qtds[l.sku] ?? 0) > 0);
  const kits = comQtd.reduce((s, l) => s + qtds[l.sku], 0);
  const marcarVarios = (ps: LinhaCatalogo[], v: boolean) => setMarcados((s) => { const n = new Set(s); ps.forEach((p) => (v ? n.add(p.sku) : n.delete(p.sku))); return n; });
  const estado = (ps: LinhaCatalogo[]) => { const k = ps.filter((p) => marcados.has(p.sku)).length; return k === 0 ? false : k === ps.length ? true : "indeterminate" as const; };

  function aplicar() {
    const r: RegraLote = regra === "fixa" || regra === "inners" ? { tipo: regra, x } : { tipo: regra };
    const { qtds: novas, cortados } = aplicarLote(alvo, r, fisica);
    setQtds((q) => ({ ...q, ...novas }));
    if (cortados) toast.warning(`${cortados} ${cortados === 1 ? "SKU cortado" : "SKUs cortados"} no saldo disponível em XPM-SC.`);
  }
  function adicionar() {
    onAdicionar(comQtd.map((l) => ({ sku: l.sku, nome: l.nome, quantidade: qtds[l.sku] })));
    setQtds({});
  }
  function ordenar(key: string) {
    setNav({ ordem: escreverOrdemKD(ordem?.key === key ? (ordem.dir === "asc" ? { key, dir: "desc" } : null) : { key, dir: "asc" }) });
  }
  const facetas = useMemo(() => {
    const t = nav.busca.trim().toLocaleLowerCase("pt-BR");
    const fac = (campo: "colecao" | "familia" | "grupo" | "classe", lista: string) => ({ valor: (l: LinhaCatalogo) => l[campo] || SEM, selecionados: lerLista(lista) });
    return opcoesFacetadas(linhas, { colecao: fac("colecao", nav.colecoes), familia: fac("familia", nav.familias), grupo: fac("grupo", nav.grupos), classe: fac("classe", nav.classes) },
      (l) => (!nav.saldo || (l.disp_origem ?? 0) > 0) && (!t || [l.cod_cadastro, l.sku, l.nome, l.ean].some((v) => v?.toLocaleLowerCase("pt-BR").includes(t))));
  }, [linhas, nav.busca, nav.saldo, nav.colecoes, nav.familias, nav.grupos, nav.classes]);
  const opcoes = (campo: "colecao" | "familia" | "grupo" | "classe") => facetas[campo].map((o) => o.valor);
  const qtdOpcao = (campo: "colecao" | "familia" | "grupo" | "classe", v: string) => facetas[campo].find((o) => o.valor === v)?.qtd ?? 0;

  return <section className="space-y-3 min-w-0">
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-9 w-full sm:w-64" placeholder="Buscar código, nome ou EAN" aria-label="Buscar no catálogo" value={nav.busca} onChange={(e) => setNav({ busca: e.target.value })} />
      {([["colecoes", "Coleção", "colecao"], ["familias", "Família", "familia"], ["grupos", "Grupo", "grupo"], ["classes", "Classe", "classe"]] as const).map(([chave, label, campo]) =>
        <FiltroMultiSelect key={chave} label={label} opcoes={opcoes(campo)} selecionados={lerLista(nav[chave])} onChange={(v) => setNav({ [chave]: escreverLista(v) })}
          rotulo={(v) => `${v === SEM ? `Sem ${label.toLocaleLowerCase("pt-BR")}` : campo === "classe" ? linhas.find((l) => l.classe === v)?.classe_rotulo ?? v : v} (${qtdOpcao(campo, v)})`} />)}
      <label className="flex items-center gap-2 text-sm"><Switch checked={nav.saldo} onCheckedChange={(v) => setNav({ saldo: v })} aria-label="Só com saldo na origem" />Só com saldo na origem</label>
      <span className="text-xs text-muted-foreground tabular-nums">{filtradas.length} de {linhas.length} produtos</span>
      <label className="flex items-center gap-2 text-sm sm:ml-auto"><Switch checked={nav.agrupar} onCheckedChange={(v) => setNav({ agrupar: v })} aria-label="Agrupar por coleção" />Agrupar por coleção</label>
    </div>
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2">
      <span className="text-sm font-medium">Preencher</span>
      <Select value={regra} onValueChange={(v) => setRegra(v as RegraLote["tipo"])}>
        <SelectTrigger className="h-9 w-56" aria-label="Regra de preenchimento"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="fixa">Quantidade fixa (kits)</SelectItem>
          <SelectItem value="inners">Inners</SelectItem>
          <SelectItem value="saldo">Todo o saldo na origem</SelectItem>
          <SelectItem value="teto" disabled={!!motivoTeto}>Completar até o teto{motivoTeto ? ` — ${motivoTeto}` : ""}</SelectItem>
        </SelectContent>
      </Select>
      {(regra === "fixa" || regra === "inners") && <Input type="number" min={0} className="h-9 w-20" aria-label="Quantidade do lote" value={x} onChange={(e) => setX(Number(e.target.value) || 0)} />}
      <Button type="button" variant="secondary" size="sm" disabled={!alvo.length || (regra === "teto" && !!motivoTeto)} onClick={aplicar}>
        Aplicar aos {marcados.size ? "marcados" : "filtrados"} ({alvo.length})
      </Button>
      {fisica && <span className="text-xs text-muted-foreground">Na Física a quantidade não passa do saldo em XPM-SC.</span>}
    </div>
    {erro ? <p role="alert" className="text-destructive">{formatError(erro)}</p> : <div className="rounded-md border bg-card overflow-auto max-h-[60vh] [--fila-topo-colado:0px]">
      <table className="w-full text-xs"><thead><tr className={LINHA_CABECALHO_COLADO}>
        <th className="p-2"><Checkbox aria-label="Marcar todos do filtro" disabled={!filtradas.length} checked={estado(filtradas)} onCheckedChange={(v) => marcarVarios(filtradas, v === true)} /></th>
        {colunas.map(([key, label]) => <CabecalhoOrdenavel key={key} rotulo={label} dir={ordem?.key === key ? ordem.dir : null} onOrdenar={() => ordenar(key)} className="p-2 h-10 whitespace-nowrap" alinharDireita={!TEXTO.has(key)} />)}
      </tr></thead>
        <tbody>{grupos.map((g) => <Fragment key={g.nome}>
          {nav.agrupar && <tr className="border-t bg-muted/50"><td colSpan={10} className="p-2"><div className="flex items-center gap-2"><Checkbox aria-label={`Marcar coleção ${g.nome}`} checked={estado(g.produtos)} onCheckedChange={(v) => marcarVarios(g.produtos, v === true)} /><span className="font-medium">{g.nome}</span><span className="text-muted-foreground tabular-nums">· {g.produtos.length} produtos</span></div></td></tr>}
          {g.produtos.map((l) => <tr key={l.sku} className="border-t hover:bg-muted/40">
            <td className="p-2"><Checkbox aria-label={`Marcar ${l.cod_cadastro ?? l.sku}`} checked={marcados.has(l.sku)} onCheckedChange={(v) => marcarVarios([l], v === true)} /></td>
            <td className="p-2"><CodProduto chave={l.sku} variant="compacto" /></td>
            <td className="p-2 min-w-40">{l.nome}</td>
            <td className="p-2 whitespace-nowrap">{l.colecao || "Sem coleção"}</td>
            <td className="p-2 whitespace-nowrap">{l.classe_rotulo ?? "—"}</td>
            <td className="p-2 text-right tabular-nums">{l.inner_kits ?? "—"}</td>
            <td className="p-2 text-right tabular-nums">{l.disp_origem}</td>
            <td className="p-2 text-right tabular-nums">{l.disp_destino ?? "—"}</td>
            <td className="p-2 text-right tabular-nums">{ja.get(l.sku) || "—"}</td>
            <td className="p-2 text-right"><Input type="number" min={0} className={`h-8 w-20 ml-auto text-right ${fisica && (qtds[l.sku] ?? 0) > (l.disp_origem ?? 0) ? "border-warning" : ""}`} aria-label={`Quantidade ${l.cod_cadastro ?? l.sku}`}
              value={qtds[l.sku] || ""} onChange={(e) => setQtds((q) => ({ ...q, [l.sku]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))} /></td>
          </tr>)}
        </Fragment>)}
          {!filtradas.length && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{carregando ? "Carregando…" : "Nenhum produto."}</td></tr>}</tbody>
      </table>
    </div>}
    <div className="flex justify-end">
      <Button type="button" disabled={!comQtd.length} onClick={adicionar}>Adicionar à transferência ({comQtd.length} {comQtd.length === 1 ? "SKU" : "SKUs"} · {kits} {kits === 1 ? "kit" : "kits"})</Button>
    </div>
  </section>;
}
