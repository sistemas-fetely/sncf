import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Info, Loader2, Save, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useEstadoTela } from "@/lib/navegacao";
import { formatBRL } from "@/lib/format-currency";
import { formatError as erroMsg } from "@/lib/format-error";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { ConteudoAba } from "@/components/AbaGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { filtrarSetores, formatarCep, margemAnel, setorDaFaixa, type SetorFreteFetely } from "@/lib/logistica/freteFetelyAnel";

type Anel = {
  id: string; codigo: string; nome: string; preco_cliente: number; custo_estimado: number;
  ordem: number; ativo: boolean; observacao: string | null; atualizado_em: string; atualizado_por: string | null;
};

const SLUG_TELA = "tela.logistica_frete_fetely";
const SLUG_EDITAR = "acao.frete_fetely_editar";

export function ParametrosFreteFetely() {
  return (
    <ConteudoAba slug={SLUG_TELA}>
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <p>Pedidos do site (Shopify) cobram o frete configurado na loja; aqui define o preço da Venda Direta/Site SP e o custo estimado de todos os pedidos Frete Fetely.</p>
        </div>
        <BlocoAneis />
        <BlocoSetores />
      </div>
    </ConteudoAba>
  );
}

function useAneis() {
  return useQuery({
    queryKey: ["frete-fetely", "aneis"],
    queryFn: async (): Promise<Anel[]> => {
      const { data, error } = await supabase.from("frete_fetely_anel").select("*").order("ordem");
      if (error) throw error;
      return (data ?? []) as Anel[];
    },
  });
}

function useNomesUsuarios(ids: string[]) {
  const chave = [...new Set(ids)].sort();
  return useQuery({
    queryKey: ["frete-fetely", "usuarios", chave],
    enabled: chave.length > 0,
    queryFn: async (): Promise<Record<string, string>> => {
      const { data, error } = await supabase.from("profiles").select("user_id, full_name").in("user_id", chave);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((p) => [p.user_id, p.full_name ?? "—"]));
    },
  });
}

function BlocoAneis() {
  const aneis = useAneis();
  const { permitido } = usePermissaoAcaoOuSuperAdmin(SLUG_EDITAR);
  const nomes = useNomesUsuarios((aneis.data ?? []).map((a) => a.atualizado_por).filter(Boolean) as string[]);

  return (
    <section className="rounded-lg border bg-card">
      <div className="border-b px-3 py-2 text-sm font-medium">Anéis</div>
      {aneis.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
        : aneis.error ? <p className="p-3 text-sm text-destructive">{erroMsg(aneis.error)}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left">
                <th>Anel</th><th className="!text-right">Preço ao cliente</th><th className="!text-right">Custo estimado</th><th className="!text-right">Margem</th>
                <th>Ativo</th><th>Observação</th><th>Atualizado em/por</th><th />
              </tr></thead>
              <tbody>{aneis.data!.map((a) => (
                <LinhaAnel key={a.id + a.atualizado_em} anel={a} podeEditar={permitido} autor={a.atualizado_por ? nomes.data?.[a.atualizado_por] : undefined} />
              ))}</tbody>
            </table>
          </div>
        )}
    </section>
  );
}

function LinhaAnel({ anel, podeEditar, autor }: { anel: Anel; podeEditar: boolean; autor?: string }) {
  const qc = useQueryClient();
  const [preco, setPreco] = useState(String(anel.preco_cliente));
  const [custo, setCusto] = useState(String(anel.custo_estimado));
  const [ativo, setAtivo] = useState(anel.ativo);
  const [obs, setObs] = useState(anel.observacao ?? "");
  const [salvando, setSalvando] = useState(false);
  const p = Number(preco.replace(",", ".")), c = Number(custo.replace(",", "."));
  const valido = preco.trim() !== "" && custo.trim() !== "" && Number.isFinite(p) && Number.isFinite(c) && p >= 0 && c >= 0;
  const mudou = p !== Number(anel.preco_cliente) || c !== Number(anel.custo_estimado) || ativo !== anel.ativo || obs.trim() !== (anel.observacao ?? "");
  const margem = valido ? margemAnel(p, c) : null;

  const salvar = async () => {
    setSalvando(true);
    try {
      const { error } = await supabase.rpc("frete_fetely_anel_salvar", {
        p_id: anel.id, p_preco_cliente: p, p_custo_estimado: c, p_ativo: ativo, p_observacao: obs,
      });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["frete-fetely"] });
      toast.success(`${anel.nome} salvo`);
    } catch (e) {
      toast.error(erroMsg(e));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <tr className="border-t tabular-nums [&>td]:px-3 [&>td]:py-1.5">
      <td className="whitespace-nowrap font-medium">{anel.nome}</td>
      <td className="text-right"><Input aria-label={`Preço ao cliente ${anel.nome}`} className="ml-auto h-8 w-24 text-right" inputMode="decimal" value={preco} onChange={(e) => setPreco(e.target.value)} disabled={!podeEditar} /></td>
      <td className="text-right"><Input aria-label={`Custo estimado ${anel.nome}`} className="ml-auto h-8 w-24 text-right" inputMode="decimal" value={custo} onChange={(e) => setCusto(e.target.value)} disabled={!podeEditar} /></td>
      <td className={`text-right ${margem?.negativa ? "text-destructive" : ""}`}>{margem ? formatBRL(margem.valor) : "—"}</td>
      <td><Switch aria-label={`Ativo ${anel.nome}`} checked={ativo} onCheckedChange={setAtivo} disabled={!podeEditar} /></td>
      <td><Input aria-label={`Observação ${anel.nome}`} className="h-8 min-w-48" value={obs} onChange={(e) => setObs(e.target.value)} disabled={!podeEditar} /></td>
      <td className="whitespace-nowrap text-xs text-muted-foreground">
        {new Date(anel.atualizado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{autor ? ` · ${autor}` : ""}
      </td>
      <td>{podeEditar && (
        <Button size="sm" variant="outline" disabled={!valido || !mudou || salvando} onClick={salvar}>
          {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar
        </Button>
      )}</td>
    </tr>
  );
}

function BlocoSetores() {
  const qc = useQueryClient();
  const aneis = useAneis();
  const { permitido } = usePermissaoAcaoOuSuperAdmin(SLUG_EDITAR);
  const [nav, setNav] = useEstadoTela({ anel: "", cep: "" }, { prefixo: "ff", replaceKeys: ["cep"] });
  const [busca, setBusca] = useState(nav.cep);
  useEffect(() => { const t = setTimeout(() => busca !== nav.cep && setNav({ cep: busca }), 250); return () => clearTimeout(t); }, [busca]); // eslint-disable-line react-hooks/exhaustive-deps
  const [movendo, setMovendo] = useState<string | null>(null);

  const setores = useQuery({
    queryKey: ["frete-fetely", "setores"],
    queryFn: async (): Promise<SetorFreteFetely[]> => {
      const { data, error } = await supabase.from("frete_vd_tabela").select("id, cep_ini, cep_fim, faixa, anel_id")
        .eq("modalidade", "frete_fetely").order("cep_ini");
      if (error) throw error;
      return (data ?? []) as SetorFreteFetely[];
    },
  });
  const lista = useMemo(() => filtrarSetores(setores.data ?? [], { anel: nav.anel, busca: nav.cep }), [setores.data, nav.anel, nav.cep]);
  const nomeAnel = (id: string | null) => aneis.data?.find((a) => a.id === id)?.nome ?? "—";

  const mover = async (s: SetorFreteFetely, anelId: string) => {
    if (anelId === s.anel_id) return;
    setMovendo(s.id);
    try {
      const { error } = await supabase.rpc("frete_fetely_setor_mover", { p_tabela_id: s.id, p_anel_id: anelId });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["frete-fetely"] });
      toast.success(`Setor ${setorDaFaixa(s.faixa)} movido para ${nomeAnel(anelId)}`);
    } catch (e) {
      toast.error(erroMsg(e));
    } finally {
      setMovendo(null);
    }
  };

  return (
    <section className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <span className="mr-auto text-sm font-medium">Setores de CEP{setores.data ? ` (${lista.length})` : ""}</span>
        <Select value={nav.anel || "todos"} onValueChange={(v) => setNav({ anel: v === "todos" ? "" : v })}>
          <SelectTrigger className="h-8 w-56" aria-label="Filtrar por anel"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os anéis</SelectItem>
            {(aneis.data ?? []).map((a) => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative">
          <Search className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Buscar por CEP" placeholder="Buscar CEP" className="h-8 w-44 pl-8" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      </div>
      {setores.isLoading ? <div className="space-y-2 p-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
        : setores.error ? <p className="p-3 text-sm text-destructive">{erroMsg(setores.error)}</p>
          : lista.length === 0 ? <p className="p-3 text-sm text-muted-foreground">Nenhum setor encontrado.</p> : (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left">
                <th>Faixa de CEP</th><th>Setor</th><th>Anel</th>
              </tr></thead>
              <tbody>{lista.map((s) => (
                <tr key={s.id} className="border-t tabular-nums [&>td]:px-3 [&>td]:py-1.5">
                  <td className="whitespace-nowrap">{formatarCep(s.cep_ini)} a {formatarCep(s.cep_fim)}</td>
                  <td>{setorDaFaixa(s.faixa)}</td>
                  <td>{permitido ? (
                    <div className="flex items-center gap-2">
                      <Select value={s.anel_id ?? ""} onValueChange={(v) => mover(s, v)} disabled={movendo === s.id}>
                        <SelectTrigger className="h-8 w-56" aria-label={`Anel do setor ${setorDaFaixa(s.faixa)}`}><SelectValue placeholder="—" /></SelectTrigger>
                        <SelectContent>{(aneis.data ?? []).map((a) => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}</SelectContent>
                      </Select>
                      {movendo === s.id && <Loader2 className="h-4 w-4 animate-spin" />}
                    </div>
                  ) : nomeAnel(s.anel_id)}</td>
                </tr>))}</tbody>
            </table>
          )}
    </section>
  );
}
