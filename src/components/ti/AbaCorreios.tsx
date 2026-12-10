import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2, CheckCircle2, XCircle, AlertCircle, Plug } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const fmt = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), "dd/MM/yyyy HH:mm", { locale: ptBR }) : "—";

const NOMES = ["correios_id", "correios_senha_api"] as const;
type Teste = { ok: boolean; mensagem: string; origem?: string; expira_em?: string; ambiente?: string };

export function AbaCorreios() {
  const qc = useQueryClient();
  const [limite, setLimite] = useState("10");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [verSenha, setVerSenha] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [teste, setTeste] = useState<Teste | null>(null);

  const { data: segredos = [] } = useQuery({
    queryKey: ["vault-segredos", "correios"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("fn_vault_listar_segredos");
      if (error) throw error;
      return ((data ?? []) as any[]).filter((s) => (NOMES as readonly string[]).includes(s.nome));
    },
  });

  const { data: cartoes = [] } = useQuery({
    queryKey: ["correios-cartao-postagem"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("correios_cartao_postagem")
        .select("cartao, contrato, dr, centro:centro_distribuicao(codigo, nome)")
        .eq("ativo", true).order("cartao");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const { data: logs = [] } = useQuery({
    queryKey: ["integracoes-sync-log", "correios", limite],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("integracoes_sync_log").select("*").eq("sistema", "correios")
        .order("created_at", { ascending: false }).limit(Number(limite));
      if (error) throw error;
      return data ?? [];
    },
  });

  const testar = async () => {
    setTestando(true); setTeste(null);
    try {
      const { data, error } = await supabase.functions.invoke("correios-teste-conexao", { body: {} });
      if (error) throw error;
      setTeste({ ok: !!data?.ok, mensagem: data?.mensagem ?? "sem resposta", origem: data?.origem, expira_em: data?.expira_em, ambiente: data?.ambiente });
    } catch (e: any) {
      setTeste({ ok: false, mensagem: formatError(e) });
    } finally {
      setTestando(false);
      qc.invalidateQueries({ queryKey: ["integracoes-sync-log", "correios"] });
    }
  };

  const gravar = async (nome: string, valor: string, descricao: string) => {
    const { error } = await (supabase as any).rpc("fn_vault_gravar_segredo", { p_nome: nome, p_valor: valor, p_descricao: descricao });
    if (error) {
      if (error.code === "42501") throw new Error("Sem permissão para gravar credenciais");
      throw error;
    }
  };

  const salvar = async () => {
    if (!senha) { toast.error("Informe o código de acesso à API"); return; }
    setSalvando(true);
    try {
      if (usuario.trim()) await gravar("correios_id", usuario.trim(), "Correios API — ID / usuário Meu Correios");
      await gravar("correios_senha_api", senha, "Correios API — código de acesso à API (CWS)");
      setSenha("");
      toast.success("Credenciais salvas");
      qc.invalidateQueries({ queryKey: ["vault-segredos", "correios"] });
      await testar();
    } catch (e: any) {
      toast.error(formatError(e));
    } finally { setSalvando(false); }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Credenciais Correios (API CWS)</CardTitle>
          <CardDescription>Os valores atuais nunca são exibidos. Para trocar, digite os novos e salve.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="correios-id">ID / usuário Meu Correios</Label>
              <Input id="correios-id" value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="Vazio mantém o atual" autoComplete="off" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="correios-senha">Código de acesso à API</Label>
              <div className="relative">
                <Input id="correios-senha" type={verSenha ? "text" : "password"} value={senha}
                  onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" className="pr-10" />
                <button type="button" onClick={() => setVerSenha((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-label={verSenha ? "Ocultar código" : "Mostrar código"}>
                  {verSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={salvar} disabled={salvando || testando}>
              {salvando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Salvar credenciais
            </Button>
            <Button variant="outline" onClick={testar} disabled={testando}>
              {testando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plug className="h-4 w-4 mr-2" />}Testar conexão
            </Button>
          </div>
          <div className="grid gap-1 text-xs text-muted-foreground">
            <div>Origem da credencial: {teste?.origem ?? "teste a conexão para ver"}{teste?.expira_em ? ` · token expira ${fmt(teste.expira_em)}` : ""}</div>
            {NOMES.map((n) => {
              const s = segredos.find((x: any) => x.nome === n);
              return <div key={n}>{n}: {s ? `atualizado em ${fmt(s.atualizado_em)} por ${s.atualizado_por ?? "—"}` : "não está no cofre"}</div>;
            })}
          </div>
          {teste && (
            <div className={teste.ok
              ? "rounded-md border border-success/40 bg-success/10 p-3 text-sm text-success"
              : "rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"}>
              <p className="whitespace-pre-wrap break-words">{teste.mensagem}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Configuração</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div><span className="text-muted-foreground">Ambiente: </span>{teste?.ambiente ?? "teste a conexão para ver"}</div>
          {cartoes.length === 0 ? (
            <div className="text-muted-foreground">Nenhum cartão de postagem ativo.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow><TableHead>Cartão</TableHead><TableHead>Contrato</TableHead><TableHead>DR</TableHead><TableHead>Centro</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {cartoes.map((c: any) => (
                  <TableRow key={c.cartao}>
                    <TableCell className="text-xs">{c.cartao}</TableCell>
                    <TableCell className="text-xs">{c.contrato ?? "—"}</TableCell>
                    <TableCell className="text-xs">{c.dr ?? "—"}</TableCell>
                    <TableCell className="text-xs">{c.centro ? `${c.centro.codigo ?? ""} ${c.centro.nome ?? ""}`.trim() : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Histórico</CardTitle>
            <Select value={limite} onValueChange={setLimite}>
              <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["5", "10", "20", "50"].map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <div className="text-center py-8 text-sm text-muted-foreground">Nenhuma execução registrada ainda.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Duração</TableHead>
                  <TableHead>Detalhe</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((l: any) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs">{format(new Date(l.created_at), "dd/MM HH:mm", { locale: ptBR })}</TableCell>
                    <TableCell className="text-xs">{l.tipo ?? "-"}</TableCell>
                    <TableCell>
                      {l.status === "sucesso" && <Badge className="bg-success hover:bg-success"><CheckCircle2 className="h-3 w-3 mr-1" /> Sucesso</Badge>}
                      {l.status === "erro" && <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Erro</Badge>}
                      {l.status === "parcial" && <Badge className="bg-warning hover:bg-warning"><AlertCircle className="h-3 w-3 mr-1" /> Parcial</Badge>}
                    </TableCell>
                    <TableCell className="text-right text-xs">{l.duracao_ms ? `${l.duracao_ms}ms` : "-"}</TableCell>
                    <TableCell className="text-xs max-w-[280px]">
                      {l.detalhes ? (
                        <Tooltip>
                          <TooltipTrigger asChild><span className="block truncate">{l.detalhes}</span></TooltipTrigger>
                          <TooltipContent className="max-w-md whitespace-pre-wrap break-words">{l.detalhes}</TooltipContent>
                        </Tooltip>
                      ) : "-"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
