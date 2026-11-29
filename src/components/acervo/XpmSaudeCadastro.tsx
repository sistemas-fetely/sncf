import { useMemo } from "react";
import { buscarTodos } from "@/lib/supabaseLotes";
import { CodProduto } from "@/components/produto/CodProduto";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { AlertTriangle, Loader2, Wrench } from "lucide-react";
import { usePermissaoAcaoOuSuperAdmin } from "@/hooks/usePermissaoAcao";
import { useAbaUrl } from "@/hooks/useAbaUrl";
import { lerColecoesUrl } from "@/components/acervo/BlingCardPainel";

interface LinhaDivergencia {
  cod_cadastro: string | null;
  sku: string | null;
  fase: string | null;
  nome_comercial: string | null;
  grupo: string | null;
  xpm_produto_id: number | null;
  codigo_xpm: string | null;
  classe: string | null;
  ncm_sncf: string | null;
  ncm_xpm: string | null;
  ean_sncf: string | null;
  ean_xpm: string | null;
  peso_kg_sncf: number | null;
  peso_kg_xpm: number | null;
  categoria_xpm: string | null;
  chegada_prevista: string | null;
  pedido_importacao: string | null;
  colecao: string | null;
}


function num(v: number | null): string {
  if (v === null || v === undefined) return "—";
  return v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

/**
 * Conciliação › XPM — complemento da grade de divergências.
 * Peso e NCM divergentes já aparecem na grade da varredura XPM (produto_campo_destino),
 * então aqui só entra o que ela não oferece: a correção de categoria bloqueada.
 */
export function XpmSaudeCadastro() {
  const qc = useQueryClient();

  // Guarda de escrita: cadastrar/corrigir no XPM exige a ação nomeada.
  // Enquanto a verificação carrega, os botões ficam travados — default seguro.
  const { permitido: podeCadastrarXpm, carregando: carregandoPermissao } =
    usePermissaoAcaoOuSuperAdmin("acao.cadastrar_produto_xpm");
  const tituloSemPermissao = carregandoPermissao
    ? "Verificando permissão…"
    : "Requer a permissão “Cadastrar produto no XPM” (acao.cadastrar_produto_xpm)";

  // Filtro por coleção (?colecao=) — escolhido na fila de cadastro; também filtra a saúde do cadastro.
  const [colecaoUrl] = useAbaUrl("", undefined, "colecao");
  const colecaoFiltro = useMemo(() => lerColecoesUrl(colecaoUrl), [colecaoUrl]);

  // LEITURA-SEM-LIMITE: só as divergências de dado (e coleção) vêm do banco, em lotes.
  const { data: saudeDados, isLoading, isError, error } = useQuery({
    queryKey: ["xpm-cadastro-divergencia", "categoria", colecaoFiltro],
    queryFn: async (): Promise<LinhaDivergencia[]> =>
      buscarTodos<LinhaDivergencia>(() => {
        let q = (supabase as any)
          .from("vw_xpm_cadastro_divergencia")
          .select("cod_cadastro, sku, fase, nome_comercial, grupo, xpm_produto_id, codigo_xpm, classe, ncm_sncf, ncm_xpm, ean_sncf, ean_xpm, peso_kg_sncf, peso_kg_xpm, categoria_xpm, chegada_prevista, pedido_importacao, colecao")
          .in("classe", ["PESO_DIVERGE", "NCM_DIVERGE"])
          .eq("categoria_xpm", "BLOCADO PARA RESSONANCIA");
        if (colecaoFiltro.length) q = q.in("colecao", colecaoFiltro);
        return q;
      }, ["cod_cadastro", "sku"]),
  });
  const saude = saudeDados ?? [];

  const corrigirCategoria = useMutation({
    mutationFn: async (sku: string) => {
      const { data, error } = await supabase.functions.invoke("gerar-planilha-xpm", {
        body: { tipo: "corrigir_categoria_xpm", skus: [sku] },
      });
      if (error) throw error;
      return (data?.resultados ?? []) as { status?: string; erro?: string }[];
    },
    onSuccess: (res) => {
      const r = res[0];
      if (r && r.status && r.status !== "ok") {
        toast.error(`Categoria não corrigida (${r.status}): ${r.erro ?? "sem detalhe"}`);
      } else {
        toast.success("Categoria corrigida no XPM");
      }
      void qc.invalidateQueries({ queryKey: ["xpm-cadastro-divergencia"] });
    },
    onError: (e) => toast.error(`Falha ao corrigir categoria: ${formatError(e)}`),
  });

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-12 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando o cruzamento com o XPM…
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar o cruzamento com o XPM</AlertTitle>
        <AlertDescription className="text-xs">{formatError(error)}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Saúde do cadastro no WMS · categoria a corrigir</CardTitle>
          <p className="text-sm text-muted-foreground">
            Produtos com divergência de peso/NCM que estão na categoria bloqueada do XPM — corrija a categoria aqui;
            peso e NCM seguem na grade abaixo. O peso 10,11 kg e o lastro 10000 são resíduo da carga
            inicial do XPM (cods 01000–01587), não erro por produto.
          </p>
        </CardHeader>
        <CardContent>
          {saude.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nenhum produto com categoria a corrigir.</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Código</TableHead>
                    <TableHead>Nome comercial</TableHead>
                    <TableHead className="text-right">Peso SNCF</TableHead>
                    <TableHead className="text-right">Peso XPM</TableHead>
                    <TableHead>NCM SNCF</TableHead>
                    <TableHead>NCM XPM</TableHead>
                    <TableHead>Categoria XPM</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {saude.map((l) => (
                    <TableRow key={l.sku ?? l.cod_cadastro}>
                      <TableCell><CodProduto chave={l.sku} variant="compacto" /></TableCell>
                      <TableCell className="text-xs">{l.nome_comercial ?? "—"}</TableCell>
                      <TableCell className="text-right text-xs">{num(l.peso_kg_sncf)}</TableCell>
                      <TableCell className="text-right text-xs">{num(l.peso_kg_xpm)}</TableCell>
                      <TableCell className="font-mono text-xs">{l.ncm_sncf ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{l.ncm_xpm ?? "—"}</TableCell>
                      <TableCell className="text-xs">{l.categoria_xpm ?? "—"}</TableCell>
                      <TableCell className="text-right">
                        {l.categoria_xpm === "BLOCADO PARA RESSONANCIA" && l.sku && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-2"
                            disabled={corrigirCategoria.isPending || !podeCadastrarXpm}
                            title={!podeCadastrarXpm ? tituloSemPermissao : undefined}
                            onClick={() => corrigirCategoria.mutate(l.sku as string)}
                          >
                            {corrigirCategoria.isPending
                              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              : <Wrench className="h-3.5 w-3.5" />}
                            Corrigir categoria
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
