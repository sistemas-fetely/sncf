import { useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatError } from "@/lib/format-error";
import { formatBRL } from "@/lib/format-currency";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CodProduto } from "@/components/produto/CodProduto";
import {
  importarItensPlanilha, resolverCodigo, textoParaMatriz, variantesCodigo,
  type LinhaIgnorada, type ProdutoCodigo,
} from "@/lib/estoque/importarItensPlanilha";

interface Produto extends ProdutoCodigo { nome_completo: string | null; preco_custo: number | null }
interface LinhaPrevia {
  codigo: string; linhaOrigem: number; quantidade: number | null; erro: string | null;
  produto: Produto | null; disponivel: number | null;
}
export interface ItemImportado { sku: string; nome: string; quantidade: number }

/** Busca produtos por qualquer forma aceita do código (sku, cod_cadastro, cod com zeros, EAN). */
export async function buscarProdutosPorCodigos(codigos: string[]): Promise<Produto[]> {
  const cand = Array.from(new Set(codigos.flatMap(variantesCodigo)));
  if (!cand.length) return [];
  const sel = "sku, cod_cadastro, ean, nome_completo, preco_custo";
  const res = await Promise.all([
    supabase.from("sncf_produtos").select(sel).in("sku", cand),
    supabase.from("sncf_produtos").select(sel).in("cod_cadastro", cand),
    supabase.from("sncf_produtos").select(sel).in("ean", cand),
  ]);
  const out = new Map<string, Produto>();
  for (const r of res) {
    if (r.error) throw r.error;
    for (const p of r.data ?? []) out.set(p.sku as string, p as unknown as Produto);
  }
  return Array.from(out.values());
}

interface Props {
  /** Centro cujo disponível aparece na prévia (aviso, não bloqueia). */
  centro: string | null;
  rotuloCentro: string;
  /** Chamado a cada processamento/alteração: itens válidos ou null (pendente/erro). */
  onChange?: (r: { itens: ItemImportado[]; total: number } | null) => void;
  /** Quando informado, mostra botão que entrega os itens da prévia válida. */
  rotuloConfirmar?: string;
  onConfirmar?: (itens: ItemImportado[]) => void;
}

export function ImportarPlanilhaItens({ centro, rotuloCentro, onChange, rotuloConfirmar, onConfirmar }: Props) {
  const [texto, setTexto] = useState("");
  const [origemProcessada, setOrigemProcessada] = useState<string | null>(null);
  const [previa, setPrevia] = useState<LinhaPrevia[] | null>(null);
  const [ignoradas, setIgnoradas] = useState<LinhaIgnorada[]>([]);
  const [verIgnoradas, setVerIgnoradas] = useState(false);
  const [processando, setProcessando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);

  async function processar(matriz: string[][], chave: string) {
    setErro(null);
    setProcessando(true);
    try {
      const r = importarItensPlanilha(matriz);
      setIgnoradas(r.ignoradas);
      const produtos = await buscarProdutosPorCodigos([...r.linhas, ...r.erros].map((l) => l.codigo).filter(Boolean));
      // Consolida por SKU resolvido (2169 e 02169 são o mesmo produto).
      const porSku = new Map<string, LinhaPrevia>();
      const linhas: LinhaPrevia[] = [];
      for (const l of r.linhas) {
        const p = resolverCodigo(l.codigo, produtos);
        if (!p) { linhas.push({ codigo: l.codigo, linhaOrigem: l.linhaOrigem, quantidade: l.quantidade, erro: "Código não encontrado", produto: null, disponivel: null }); continue; }
        const atual = porSku.get(p.sku);
        if (atual) atual.quantidade = (atual.quantidade ?? 0) + l.quantidade;
        else { const n = { codigo: p.sku, linhaOrigem: l.linhaOrigem, quantidade: l.quantidade, erro: null, produto: p, disponivel: null }; porSku.set(p.sku, n); linhas.push(n); }
      }
      for (const e of r.erros) {
        linhas.push({ codigo: e.codigo || "—", linhaOrigem: e.linhaOrigem, quantidade: null, erro: `${e.motivo} (${e.texto})`, produto: resolverCodigo(e.codigo, produtos), disponivel: null });
      }
      const skus = linhas.filter((l) => l.produto).map((l) => l.produto!.sku);
      if (centro && skus.length) {
        const { data, error } = await supabase.from("vw_estoque_centro").select("sku, disponivel").eq("centro", centro).in("sku", skus);
        if (error) throw error;
        const d = new Map((data ?? []).map((x) => [x.sku as string, Number(x.disponivel ?? 0)]));
        for (const l of linhas) if (l.produto) l.disponivel = d.get(l.produto.sku) ?? 0;
      }
      linhas.sort((a, b) => a.linhaOrigem - b.linhaOrigem);
      setPrevia(linhas);
      setOrigemProcessada(chave);
      if (!linhas.length) setErro("Nada para processar: nenhuma linha com código e quantidade.");
      const ok = linhas.length > 0 && linhas.every((l) => !l.erro);
      onChange?.(ok ? {
        itens: linhas.map((l) => ({ sku: l.produto!.sku, nome: l.produto!.nome_completo ?? "", quantidade: l.quantidade! })),
        total: linhas.reduce((s, l) => s + (l.produto!.preco_custo ?? 0) * l.quantidade!, 0),
      } : null);
    } catch (e) {
      setPrevia(null);
      onChange?.(null);
      setErro(formatError(e));
      toast.error(formatError(e));
    } finally {
      setProcessando(false);
    }
  }

  async function lerArquivo(f: File) {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const matriz = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: true });
      setTexto("");
      await processar(matriz.map((r) => r.map((c) => String(c ?? ""))), `arquivo:${f.name}`);
    } catch (e) {
      toast.error(`Não foi possível ler a planilha: ${formatError(e)}`);
    }
  }

  const desatualizada = previa !== null && origemProcessada !== null && !origemProcessada.startsWith("arquivo:") && origemProcessada !== texto;
  const comErro = !!previa?.some((l) => l.erro);
  const validos = (previa ?? []).filter((l) => !l.erro);
  const kits = validos.reduce((s, l) => s + (l.quantidade ?? 0), 0);

  return (
    <div className="space-y-3">
      <Textarea
        rows={8}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          if (previa) onChange?.(null);
        }}
        placeholder="Cole do Excel (com ou sem cabeçalho) ou suba o arquivo. Aceita SKU, código curto (ex. 2169) ou EAN."
        className="font-mono text-xs"
        aria-label="Itens colados da planilha"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" disabled={processando || !texto.trim()}
          onClick={() => void processar(textoParaMatriz(texto), texto)}>
          {processando && <Loader2 className="h-4 w-4 animate-spin" />}Processar
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={processando} onClick={() => arquivoRef.current?.click()}>
          <Upload className="h-4 w-4" />Subir planilha (.xlsx, .xls, .csv)
        </Button>
        <input ref={arquivoRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void lerArquivo(f); }} />
        {desatualizada && <p className="text-xs text-warning">Texto alterado — clique em Processar de novo.</p>}
        {comErro && !desatualizada && <p className="text-xs text-destructive">Corrija as linhas em vermelho e processe de novo.</p>}
      </div>
      {erro && <p className="text-xs text-destructive">{erro}</p>}
      {previa && (
        <p className="text-xs text-muted-foreground">
          {validos.length} {validos.length === 1 ? "SKU" : "SKUs"} · {kits} {kits === 1 ? "kit" : "kits"} · {ignoradas.length}{" "}
          {ignoradas.length === 1 ? "linha ignorada" : "linhas ignoradas"}
          {ignoradas.length > 0 && (
            <button type="button" className="ml-2 underline" onClick={() => setVerIgnoradas((v) => !v)}>
              {verIgnoradas ? "ocultar ignoradas" : "ver ignoradas"}
            </button>
          )}
        </p>
      )}
      {previa && verIgnoradas && ignoradas.length > 0 && (
        <ul className="max-h-40 overflow-y-auto rounded-md border p-2 text-xs text-muted-foreground">
          {ignoradas.map((i) => <li key={i.linhaOrigem}>Linha {i.linhaOrigem}: {i.motivo}</li>)}
        </ul>
      )}
      {previa && previa.length > 0 && (
        <div className="max-h-[420px] overflow-y-auto rounded-md border">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>Código</TableHead>
                <TableHead>Nome</TableHead>
                <TableHead className="text-right">Quantidade</TableHead>
                {centro && <TableHead className="text-right">Disponível {rotuloCentro}</TableHead>}
                <TableHead className="text-right">Custo unitário</TableHead>
                <TableHead className="text-right">Subtotal</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {previa.map((r) => {
                const acima = r.disponivel !== null && r.quantidade !== null && r.quantidade > r.disponivel;
                return (
                  <TableRow key={`${r.codigo}-${r.linhaOrigem}`} className={r.erro ? "bg-destructive/5" : ""}>
                    <TableCell>{r.produto ? <CodProduto chave={r.produto.sku} variant="compacto" /> : <span className="font-mono text-xs">{r.codigo}</span>}</TableCell>
                    <TableCell className="text-sm">
                      {r.erro === "Código não encontrado" ? <Badge variant="destructive">Código não encontrado</Badge> : r.produto?.nome_completo ?? "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-sm">
                      {r.quantidade !== null && !r.erro ? r.quantidade : r.erro && r.erro !== "Código não encontrado" ? <span className="text-destructive">{r.erro}</span> : r.quantidade ?? "—"}
                    </TableCell>
                    {centro && (
                      <TableCell className={`text-right tabular-nums text-sm ${acima ? "font-medium text-destructive" : ""}`}>
                        {r.disponivel ?? "—"}
                      </TableCell>
                    )}
                    <TableCell className="text-right tabular-nums text-sm">{r.produto ? formatBRL(r.produto.preco_custo) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums text-sm">
                      {r.produto && !r.erro && r.quantidade !== null ? formatBRL((r.produto.preco_custo ?? 0) * r.quantidade) : "—"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {rotuloConfirmar && onConfirmar && previa && !comErro && !desatualizada && validos.length > 0 && (
        <Button type="button" variant="outline" onClick={() => {
          onConfirmar(validos.map((l) => ({ sku: l.produto!.sku, nome: l.produto!.nome_completo ?? "", quantidade: l.quantidade! })));
          setTexto(""); setPrevia(null); setIgnoradas([]);
        }}>{rotuloConfirmar}</Button>
      )}
    </div>
  );
}
