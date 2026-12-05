/**
 * Entrada de itens por planilha (Transferências Internas e Baixa para uso).
 * Puro: recebe matriz de células e devolve linhas consolidadas + ignoradas + erros.
 */
export interface LinhaPlanilha { codigo: string; quantidade: number; linhaOrigem: number }
export interface LinhaIgnorada { linhaOrigem: number; motivo: string }
export interface LinhaErro { codigo: string; texto: string; linhaOrigem: number; motivo: string }
export interface ResultadoPlanilha { linhas: LinhaPlanilha[]; ignoradas: LinhaIgnorada[]; erros: LinhaErro[] }

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const CAB_CODIGO = new Set(["sku", "codigo", "cod", "cod cadastro", "cod. cadastro", "codigo cadastro", "ean", "cod_cadastro"]);
const CAB_QTD = new Set(["qtd", "qtd.", "quantidade", "kits", "qtde", "qtde.", "unidades"]);

/** Texto colado: TAB; senão ; ou ,; senão espaços. */
export function textoParaMatriz(texto: string): string[][] {
  return texto.split(/\r?\n/).map((l) => {
    if (l.includes("\t")) return l.split("\t");
    if (/[;]/.test(l)) return l.split(";");
    if (/,/.test(l) && !/^\s*[^,]*\d,\d+\s*$/.test(l)) return l.split(",");
    return l.trim().split(/\s+/);
  });
}

/** "1.234" → 1234; "1,5" → 1.5; vazio → null; texto → NaN. */
function numero(s: string): number | null {
  const t = s.trim();
  if (t === "") return null;
  if (!/^-?[\d.,]+$/.test(t)) return NaN;
  let v = t;
  if (/^-?\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  else v = v.replace(",", ".");
  return Number(v);
}
const pareceCodigo = (s: string) => { const t = s.trim(); return t !== "" && !/\s/.test(t); };

export function importarItensPlanilha(matriz: string[][]): ResultadoPlanilha {
  const ignoradas: LinhaIgnorada[] = [];
  const erros: LinhaErro[] = [];
  const brutas: LinhaPlanilha[] = [];
  const limpa = matriz.map((r) => r.map((c) => String(c ?? "").trim()));

  let cab = -1, colCod = -1, colQtd = -1;
  for (let i = 0; i < limpa.length && cab < 0; i++) {
    const n = limpa[i].map(norm);
    const c = n.findIndex((x) => CAB_CODIGO.has(x));
    const q = n.findIndex((x) => CAB_QTD.has(x));
    if (c >= 0 && q >= 0) { cab = i; colCod = c; colQtd = q; }
  }

  limpa.forEach((r, i) => {
    const linhaOrigem = i + 1;
    if (r.every((c) => c === "")) { ignoradas.push({ linhaOrigem, motivo: "Linha vazia" }); return; }
    if (cab >= 0 && i < cab) { ignoradas.push({ linhaOrigem, motivo: "Antes do cabeçalho" }); return; }
    if (i === cab) { ignoradas.push({ linhaOrigem, motivo: "Cabeçalho" }); return; }
    const primeiro = norm(r.find((c) => c !== "") ?? "");
    if (primeiro.startsWith("subtotal") || primeiro.startsWith("total")) {
      ignoradas.push({ linhaOrigem, motivo: "Linha de total" }); return;
    }
    let cod: string, qtdTxt: string;
    if (cab >= 0) {
      cod = r[colCod] ?? ""; qtdTxt = r[colQtd] ?? "";
    } else {
      let q = -1;
      for (let k = r.length - 1; k >= 0; k--) if (numero(r[k]) !== null && !Number.isNaN(numero(r[k]))) { q = k; break; }
      const c = r.findIndex((x, k) => k !== q && pareceCodigo(x));
      cod = c >= 0 ? r[c] : ""; qtdTxt = q >= 0 ? r[q] : "";
      // Uma única coluna numérica: é código sem quantidade.
      if (c < 0 && q >= 0 && r.filter((x) => x !== "").length === 1) { cod = r[q]; qtdTxt = ""; }
    }
    if (cod === "" && qtdTxt === "") { ignoradas.push({ linhaOrigem, motivo: "Sem código e sem quantidade (título/categoria)" }); return; }
    const n = numero(qtdTxt);
    if (n === null || n === 0) { ignoradas.push({ linhaOrigem, motivo: "Quantidade 0 ou vazia" }); return; }
    if (cod === "") { erros.push({ codigo: "", texto: qtdTxt, linhaOrigem, motivo: "Linha sem código" }); return; }
    if (Number.isNaN(n) || !Number.isInteger(n) || n < 0) {
      erros.push({ codigo: cod, texto: qtdTxt, linhaOrigem, motivo: "Quantidade inválida" }); return;
    }
    brutas.push({ codigo: cod, quantidade: n, linhaOrigem });
  });

  const mapa = new Map<string, LinhaPlanilha>();
  for (const l of brutas) {
    const k = l.codigo.toLowerCase();
    const atual = mapa.get(k);
    if (atual) atual.quantidade += l.quantidade;
    else mapa.set(k, { ...l });
  }
  return { linhas: Array.from(mapa.values()), ignoradas, erros };
}

export interface ProdutoCodigo { sku: string; cod_cadastro: string | null; ean: string | null }

/** Candidatos de busca para um código (sku, cod_cadastro, cod_cadastro com zeros, EAN). */
export function variantesCodigo(codigo: string): string[] {
  const c = codigo.trim();
  const v = [c];
  if (/^\d+$/.test(c) && c.length < 5) v.push(c.padStart(5, "0"));
  return v;
}

/** Resolve na ordem: sku exato, cod_cadastro exato, cod_cadastro com zeros (até 5), EAN. */
export function resolverCodigo<P extends ProdutoCodigo>(codigo: string, produtos: P[]): P | null {
  const c = codigo.trim();
  const lc = c.toLowerCase();
  return (
    produtos.find((p) => p.sku.toLowerCase() === lc) ??
    produtos.find((p) => (p.cod_cadastro ?? "").toLowerCase() === lc) ??
    (/^\d+$/.test(c) && c.length < 5 ? produtos.find((p) => p.cod_cadastro === c.padStart(5, "0")) : undefined) ??
    produtos.find((p) => p.ean === c) ??
    null
  );
}
