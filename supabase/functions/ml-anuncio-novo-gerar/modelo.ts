// Leitura e escrita cirúrgica do modelo "Anunciar em massa" do ML (ETAPA 3 ML-PLANILHA, 29/11/2026).
// Uma aba por categoria: linha 1 = caminho da categoria, linha 3 = cabeçalho, linha 4 = "Obrigatório",
// dados a partir da linha 9. Nunca regrava o xlsx com biblioteca: edita só o XML das abas usadas e copia o resto.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "npm:fflate@0.8.2";

export const LINHA_CATEGORIA = 1, LINHA_CABECALHO = 3, LINHA_OBRIGATORIO = 4, PRIMEIRA_LINHA_DADOS = 9;

const xmlUnesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textoSi = (si: string) => [...si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlUnesc(m[1])).join("");
export function colParaNum(col: string) { let n = 0; for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
export function numParaCol(n: number) { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }

function lerSharedStrings(arqs: Record<string, Uint8Array>): string[] {
  const x = arqs["xl/sharedStrings.xml"]; if (!x) return [];
  return [...strFromU8(x).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoSi(m[1]));
}
function valorCelula(attrs: string, corpo: string, ss: string[]): string | null {
  const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
  if (t === "inlineStr") { const is = /<is>([\s\S]*?)<\/is>/.exec(corpo); return is ? textoSi(is[1]) : null; }
  const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
  if (v == null) return null;
  return t === "s" ? ss[Number(v)] ?? null : xmlUnesc(v);
}
function linhaXml(xml: string, n: number): string | null {
  return new RegExp(`<row\\b[^>]*\\br="${n}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`).exec(xml)?.[0] ?? null;
}
function celulas(row: string) {
  return [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ attrs: m[1], corpo: m[2] ?? "", col: /\br="([A-Z]+)\d+"/.exec(m[1])?.[1] ?? "" }));
}
function abas(arqs: Record<string, Uint8Array>): { nome: string; path: string }[] {
  const wb = strFromU8(arqs["xl/workbook.xml"] ?? new Uint8Array());
  const rels = strFromU8(arqs["xl/_rels/workbook.xml.rels"] ?? new Uint8Array());
  return [...wb.matchAll(/<sheet\b[^>]*>/g)].map((x) => x[0]).flatMap((t) => {
    const nome = xmlUnesc(/\bname="([^"]*)"/.exec(t)?.[1] ?? "");
    const rid = /\br:id="([^"]+)"/.exec(t)?.[1];
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((r) => r[0]).find((r) => new RegExp(`\\bId="${rid}"`).test(r));
    const alvo = rel && /\bTarget="([^"]+)"/.exec(rel)?.[1];
    if (!alvo) return [];
    const path = alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo}`;
    return arqs[path] ? [{ nome, path }] : [];
  });
}

export interface ColunaModelo { col: string; cabecalho: string; obrigatoria: boolean }
export interface AbaModelo { nome: string; path: string; categoria: string; colunas: ColunaModelo[] }

/** Abas de categoria do modelo (as que têm caminho na linha 1 e cabeçalho na linha 3). */
export function lerModelo(bytes: Uint8Array): AbaModelo[] {
  const arqs = unzipSync(bytes);
  const ss = lerSharedStrings(arqs);
  const out: AbaModelo[] = [];
  for (const a of abas(arqs)) {
    const xml = strFromU8(arqs[a.path]);
    const r1 = linhaXml(xml, LINHA_CATEGORIA), r3 = linhaXml(xml, LINHA_CABECALHO);
    if (!r1 || !r3) continue;
    const categoria = celulas(r1).map((c) => valorCelula(c.attrs, c.corpo, ss)?.trim()).find((v) => !!v) ?? "";
    if (!categoria) continue;
    const r4 = linhaXml(xml, LINHA_OBRIGATORIO);
    const obrig = new Map((r4 ? celulas(r4) : []).map((c) => [c.col, (valorCelula(c.attrs, c.corpo, ss) ?? "")]));
    const colunas = celulas(r3).flatMap((c) => {
      const cab = (valorCelula(c.attrs, c.corpo, ss) ?? "").split(/\r?\n/)[0].trim();
      return cab ? [{ col: c.col, cabecalho: cab, obrigatoria: /obrigat/i.test(obrig.get(c.col) ?? "") }] : [];
    });
    if (colunas.length) out.push({ nome: a.nome, path: a.path, categoria, colunas });
  }
  return out;
}

export type Valor = string | number | null;
/**
 * Escreve as linhas de dados (a partir da 9) nas abas pedidas; linhas 1–8 ficam intactas.
 * Linhas de dados antigas (>= 9) saem de TODAS as abas de categoria, para o ML não receber linhas vazias/antigas.
 */
export function escreverModelo(bytes: Uint8Array, porAba: Map<string, Map<string, Valor>[]>, abasCategoria: string[]): Uint8Array {
  const arqs = unzipSync(bytes);
  const mapa = new Map(abas(arqs).map((a) => [a.nome, a.path]));
  for (const nome of porAba.keys()) if (!mapa.has(nome)) throw new Error(`Aba "${nome}" não existe no modelo.`);
  const saida: Zippable = {};
  const alterar = new Set(abasCategoria.map((n) => mapa.get(n)).filter(Boolean) as string[]);
  for (const [path, dados] of Object.entries(arqs)) {
    if (!alterar.has(path)) { saida[path] = dados; continue; }
    const nome = [...mapa.entries()].find(([, p]) => p === path)![0];
    let xml = strFromU8(dados);
    const modelo9 = linhaXml(xml, PRIMEIRA_LINHA_DADOS);
    const estilo = new Map((modelo9 ? celulas(modelo9) : []).map((c) => [c.col, /\bs="(\d+)"/.exec(c.attrs)?.[1]]));
    xml = xml.replace(/<row\b([^>]*?)(?:\/>|>[\s\S]*?<\/row>)/g, (row, attrs: string) => Number(/\br="(\d+)"/.exec(attrs)?.[1]) >= PRIMEIRA_LINHA_DADOS ? "" : row);
    const linhas = (porAba.get(nome) ?? []).map((vals, i) => {
      const n = PRIMEIRA_LINHA_DADOS + i;
      const cels = [...vals.entries()].filter(([, v]) => v != null && v !== "").sort(([a], [b]) => colParaNum(a) - colParaNum(b)).map(([col, v]) => {
        const s = estilo.get(col) ? ` s="${estilo.get(col)}"` : "";
        return typeof v === "number" ? `<c r="${col}${n}"${s}><v>${v}</v></c>` : `<c r="${col}${n}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
      }).join("");
      return `<row r="${n}">${cels}</row>`;
    }).join("");
    xml = /<sheetData\s*\/>/.test(xml) ? xml.replace(/<sheetData\s*\/>/, `<sheetData>${linhas}</sheetData>`) : xml.replace(/<\/sheetData>/, `${linhas}</sheetData>`);
    let maxCol = 1, maxRow = 1;
    for (const c of xml.matchAll(/<c\b[^>]*\br="([A-Z]+)(\d+)"/g)) { maxCol = Math.max(maxCol, colParaNum(c[1])); maxRow = Math.max(maxRow, Number(c[2])); }
    xml = xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${numParaCol(maxCol)}${maxRow}"/>`);
    saida[path] = strToU8(xml);
  }
  return zipSync(saida, { level: 6 });
}

export function nomeArquivoAnuncioNovo(original: string, n: number) {
  return original.replace(/\.xlsx$/i, "") + `_sncf_${n}anuncios.xlsx`;
}
