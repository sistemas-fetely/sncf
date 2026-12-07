// Modelo "basic template" da Shopee (criação em massa). Aba "Modelo": linha 1 = chaves técnicas (ps_category…),
// linha 2 = "basic" + hash da loja, linhas 3–6 = títulos/obrigatoriedade/instruções, dados a partir da linha 7.
// Colunas sempre pela CHAVE da linha 1, nunca pela posição. Nunca regrava o xlsx com biblioteca: edita só o XML
// da aba Modelo (linhas >= 7) e copia todas as outras partes do ZIP intactas.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "npm:fflate@0.8.2";

export const LINHA_CHAVES = 1, PRIMEIRA_LINHA_DADOS = 7;
export const CHAVES_OBRIGATORIAS = ["ps_category", "ps_product_name", "ps_product_description", "ps_price", "ps_stock", "ps_item_cover_image", "ps_weight"];

const xmlUnesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textoSi = (si: string) => [...si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlUnesc(m[1])).join("");
const colParaNum = (col: string) => { let n = 0; for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };
const numParaCol = (n: number) => { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

function sharedStrings(arqs: Record<string, Uint8Array>): string[] {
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
const linhaXml = (xml: string, n: number) => new RegExp(`<row\\b[^>]*\\br="${n}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`).exec(xml)?.[0] ?? null;
const celulas = (row: string) => [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ attrs: m[1], corpo: m[2] ?? "", col: /\br="([A-Z]+)\d+"/.exec(m[1])?.[1] ?? "" }));

function abas(arqs: Record<string, Uint8Array>): { nome: string; path: string }[] {
  const wb = strFromU8(arqs["xl/workbook.xml"] ?? new Uint8Array());
  const rels = strFromU8(arqs["xl/_rels/workbook.xml.rels"] ?? new Uint8Array());
  return [...wb.matchAll(/<sheet\b[^>]*>/g)].map((x) => x[0]).flatMap((t) => {
    const nome = xmlUnesc(/\bname="([^"]*)"/.exec(t)?.[1] ?? "");
    const rid = /\br:id="([^"]+)"/.exec(t)?.[1];
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((r) => r[0]).find((r) => new RegExp(`\\bId="${rid}"`).test(r));
    const alvo = rel && /\bTarget="([^"]+)"/.exec(rel)?.[1];
    if (!alvo) return [];
    const path = alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, "")}`;
    return arqs[path] ? [{ nome, path }] : [];
  });
}

export interface ModeloShopee { aba: string; path: string; colunas: Map<string, string> }
export type Valor = string | number | null;

/** Aba Modelo (ou a primeira aba cuja linha 1 tem ps_category) com o mapa chave → coluna. */
export function lerModeloShopee(bytes: Uint8Array): ModeloShopee {
  const arqs = unzipSync(bytes);
  const ss = sharedStrings(arqs);
  const lista = abas(arqs);
  const ordem = [...lista.filter((a) => a.nome.trim().toLowerCase() === "modelo"), ...lista.filter((a) => a.nome.trim().toLowerCase() !== "modelo")];
  for (const a of ordem) {
    const r1 = linhaXml(strFromU8(arqs[a.path]), LINHA_CHAVES);
    if (!r1) continue;
    const colunas = new Map<string, string>();
    for (const c of celulas(r1)) { const v = valorCelula(c.attrs, c.corpo, ss)?.split("|")[0].trim(); if (v && !colunas.has(v)) colunas.set(v, c.col); }
    if (!colunas.has("ps_category")) continue;
    const faltam = CHAVES_OBRIGATORIAS.filter((k) => !colunas.has(k));
    if (faltam.length) throw new Error(`a linha 1 da aba "${a.nome}" não tem as chaves ${faltam.join(", ")}`);
    return { aba: a.nome, path: a.path, colunas };
  }
  throw new Error('nenhuma aba com a chave "ps_category" na linha 1 — é o modelo de criação em massa da Shopee?');
}

/** Escreve as linhas (chave → valor) a partir da linha 7; linhas 1–6 e as outras partes ficam intactas. */
export function escreverModeloShopee(bytes: Uint8Array, modelo: ModeloShopee, linhas: Map<string, Valor>[]): Uint8Array {
  const arqs = unzipSync(bytes);
  const saida: Zippable = {};
  for (const [path, dados] of Object.entries(arqs)) {
    if (path !== modelo.path) { saida[path] = dados; continue; }
    let xml = strFromU8(dados);
    const modelo7 = linhaXml(xml, PRIMEIRA_LINHA_DADOS);
    const estilo = new Map((modelo7 ? celulas(modelo7) : []).map((c) => [c.col, /\bs="(\d+)"/.exec(c.attrs)?.[1]]));
    xml = xml.replace(/<row\b([^>]*?)(?:\/>|>[\s\S]*?<\/row>)/g, (row, attrs: string) => Number(/\br="(\d+)"/.exec(attrs)?.[1]) >= PRIMEIRA_LINHA_DADOS ? "" : row);
    const rows = linhas.map((vals, i) => {
      const n = PRIMEIRA_LINHA_DADOS + i;
      const cels = [...vals.entries()].flatMap(([chave, v]) => {
        const col = modelo.colunas.get(chave);
        if (!col) throw new Error(`O modelo não tem a coluna ${chave}.`);
        return v == null || v === "" ? [] : [[col, v] as const];
      }).sort(([a], [b]) => colParaNum(a) - colParaNum(b)).map(([col, v]) => {
        const s = estilo.get(col) ? ` s="${estilo.get(col)}"` : "";
        return typeof v === "number" ? `<c r="${col}${n}"${s}><v>${v}</v></c>` : `<c r="${col}${n}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
      }).join("");
      return `<row r="${n}">${cels}</row>`;
    }).join("");
    xml = /<sheetData\s*\/>/.test(xml) ? xml.replace(/<sheetData\s*\/>/, `<sheetData>${rows}</sheetData>`) : xml.replace(/<\/sheetData>/, `${rows}</sheetData>`);
    let maxCol = 1, maxRow = 1;
    for (const c of xml.matchAll(/<c\b[^>]*\br="([A-Z]+)(\d+)"/g)) { maxCol = Math.max(maxCol, colParaNum(c[1])); maxRow = Math.max(maxRow, Number(c[2])); }
    xml = xml.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${numParaCol(maxCol)}${maxRow}"/>`);
    saida[path] = strToU8(xml);
  }
  return zipSync(saida, { level: 6 });
}

export const nomeArquivoShopee = (original: string, n: number) => original.replace(/\.xlsx$/i, "") + `_sncf_${n}produtos.xlsx`;
