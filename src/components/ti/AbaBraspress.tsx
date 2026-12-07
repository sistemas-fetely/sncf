import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2, RefreshCw, CheckCircle2, XCircle, AlertCircle, Plug } from "lucide-react";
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
import { useSaudeIntegracaoSistema, ehFalhaAutenticacao } from "@/hooks/logistica/useSaudeIntegracao";

const fmt = (iso: string | null | undefined) =>
  iso ? format(new Date(iso), "dd/MM/yyyy HH:mm", { locale: ptBR }) : "—";

export function AbaBraspress() {
  const qc = useQueryClient();
  const { data: saude } = useSaudeIntegracaoSistema("braspress");
  const [limite, setLimite] = useState("10");
  const [usuario, setUsuario] = useState("");
  const [senha, setSenha] = useState("");
  const [verSenha, setVerSenha] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [teste, setTeste] = useState<{ ok: boolean; mensagem: string } | null>(null);

  const { data: cfgRow } = useQuery({
    queryKey: ["integracoes-config", "braspress"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("integracoes_config").select("config").eq("sistema", "braspress").maybeSingle();
      if (error) throw error;
      return (data?.config ?? {}) as Record<string, any>;
    },
  });
  const cfg = cfgRow ?? {};
  useEffect(() => { if (cfgRow?.usuario) setUsuario(String(cfgRow.usuario)); }, [cfgRow?.usuario]);

  const { data: logs = [] } = useQuery({
    queryKey: ["integracoes-sync-log", "braspress", limite],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("integracoes_sync_log").select("*").eq("sistema", "braspress")
        .order("created_at", { ascending: false }).limit(Number(limite));
      if (error) throw error;
      return data ?? [];
    },
  });

  const falhaAuth = ehFalhaAutenticacao(saude);
  const falhando = saude?.ultimo_status === "erro";

  const salvar = async () => {
    if (!usuario.trim() || !senha) { toast.error("Informe usuário e senha"); return; }
    if (!cfg.vault_key) { toast.error("Configuração Braspress sem vault_key"); return; }
    setSalvando(true);
    try {
      const { error } = await (supabase as any).rpc("fn_vault_gravar_segredo", {
        p_nome: cfg.vault_key,
        p_valor: `${usuario.trim()}:${senha}`,
        p_descricao: "Braspress API — usuario:senha (Basic)",
      });
      if (error) {
        if (error.code === "42501") { toast.error("Sem permissão para gravar credenciais"); return; }
        throw error;
      }
      if (usuario.trim() !== String(cfg.usuario ?? "")) {
        const { error: e2 } = await supabase.from("integracoes_config")
          .update({ config: { ...cfg, usuario: usuario.trim() } }).eq("sistema", "braspress");
        if (e2) throw e2;
      }
      setSenha("");
      toast.success("Credenciais salvas");
      qc.invalidateQueries({ queryKey: ["integracoes-config", "braspress"] });
    } catch (e: any) {
      toast.error(formatError(e));
    } finally { setSalvando(false); }
  };

  const testar = async () => {
    setTestando(true); setTeste(null);
    try {
      const { data, error } = await supabase.functions.invoke("braspress-rastreio-sync", { body: { teste: true } });
      if (error) throw error;
      setTeste({ ok: !!data?.ok, mensagem: data?.mensagem ?? data?.erro ?? "sem resposta" });
    } catch (e: any) {
      setTeste({ ok: false, mensagem: formatError(e) });
    } finally { setTestando(false); }
  };

  const sincronizar = async () => {
    setSincronizando(true);
    try {
      const { data, error } = await supabase.functions.invoke("braspress-rastreio-sync", { body: {} });
      if (error) throw error;
      if (data?.erro_autenticacao) toast.error(data.mensagem);
      else if (data?.ok) toast.success(`Sincronizado: ${data.atualizados ?? 0} atualizados, ${data.criados ?? 0} criados`);
      else toast.error(`Sincronização com ${data?.erros ?? "?"} erro(s)`);
    } catch (e: any) {
      toast.error(formatError(e));
    } finally {
      setSincronizando(false);
      qc.invalidateQueries({ queryKey: ["integracao-saude"] });
      qc.invalidateQueries({ queryKey: ["integracoes-sync-log", "braspress"] });
    }
  };

  const badge = !saude ? <Badge variant="outline">Sem execuções</Badge>
    : saude.ultimo_status === "sucesso" ? <Badge className="bg-success hover:bg-success">Conectado</Badge>
    : falhaAuth ? <Badge variant="destructive">Falha de autenticação</Badge>
    : falhando ? <Badge variant="destructive">Erro</Badge>
    : <Badge variant="outline">{saude.ultimo_status}</Badge>;

  return (
    <div className="space-y-6">
      <div className="flex justify-end">{badge}</div>

      {falhando && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <p className="font-medium mb-1">
            Falhando desde {fmt(saude?.falhando_desde)} · {saude?.execucoes_com_erro_seguidas ?? 0} execuções seguidas com erro · último sucesso {fmt(saude?.ultimo_sucesso_em)}
          </p>
          <p className="whitespace-pre-wrap break-words">{saude?.ultimo_detalhe}</p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Credenciais Braspress</CardTitle>
          <CardDescription>A senha atual nunca é exibida. Para trocar, digite a nova senha e salve.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="braspress-usuario">Usuário</Label>
              <Input id="braspress-usuario" value={usuario} onChange={(e) => setUsuario(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="braspress-senha">Senha</Label>
              <div className="relative">
                <Input id="braspress-senha" type={verSenha ? "text" : "password"} value={senha}
                  onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" className="pr-10" />
                <button type="button" onClick={() => setVerSenha((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-label={verSenha ? "Ocultar senha" : "Mostrar senha"}>
                  {verSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={salvar} disabled={salvando}>
              {salvando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Salvar credenciais
            </Button>
            <Button variant="outline" onClick={testar} disabled={testando}>
              {testando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plug className="h-4 w-4 mr-2" />}Testar conexão
            </Button>
            <Button variant="outline" onClick={sincronizar} disabled={sincronizando}>
              {sincronizando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}Sincronizar agora
            </Button>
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
        <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
          <div><span className="text-muted-foreground">URL base: </span>{cfg.base_url ?? "—"}</div>
          <div><span className="text-muted-foreground">CNPJ tomador: </span>{cfg.cnpj_tomador ?? "—"}</div>
          <div><span className="text-muted-foreground">Ambiente: </span>{cfg.ambiente ?? "—"}</div>
          <div className="text-muted-foreground">Sincronização automática a cada 2 horas</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Histórico de sincronizações</CardTitle>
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
            <div className="text-center py-8 text-sm text-muted-foreground">Nenhuma sincronização registrada ainda.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Atualizados</TableHead>
                  <TableHead className="text-right">Erros</TableHead>
                  <TableHead className="text-right">Duração</TableHead>
                  <TableHead>Detalhe</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((l: any) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs">{format(new Date(l.created_at), "dd/MM HH:mm", { locale: ptBR })}</TableCell>
                    <TableCell>
                      {l.status === "sucesso" && <Badge className="bg-success hover:bg-success"><CheckCircle2 className="h-3 w-3 mr-1" /> Sucesso</Badge>}
                      {l.status === "erro" && <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" /> Erro</Badge>}
                      {l.status === "parcial" && <Badge className="bg-warning hover:bg-warning"><AlertCircle className="h-3 w-3 mr-1" /> Parcial</Badge>}
                      {l.status === "executando" && <Badge variant="outline"><Loader2 className="h-3 w-3 mr-1 animate-spin" /> Executando</Badge>}
                      {l.status === "cancelado" && <Badge variant="outline" className="text-muted-foreground"><XCircle className="h-3 w-3 mr-1" /> Cancelado</Badge>}
                    </TableCell>
                    <TableCell className="text-right text-xs">{l.registros_atualizados ?? 0}</TableCell>
                    <TableCell className="text-right text-xs">{l.registros_erro ?? 0}</TableCell>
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
