// F2 · Edição cirúrgica da planilha "Modifique seus anúncios" do ML (29/11/2026).
// Princípio: manter o pacote original, mas devolver só as linhas de anúncios marcadas, sem renumerar.
// Nunca regrava o xlsx com biblioteca (perderia validações/abas ocultas): abre o zip, edita só o
// XML da aba "Anúncios" (sheetN.xml) e copia todas as outras entradas do zip sem tocar no conteúdo.
// Coluna pela chave da linha 1 (nunca posição); linha pela posição gravada na leitura, conferindo o MLB.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "npm:fflate@0.8.2";

export type CampoMl = "PRICE" | "STATUS" | "DESCRIPTION" | "LOCAL_PICKUP";
export interface Alteracao { mlb: string; campo: CampoMl; valor: string | number; linha: number }
export interface Resultado { bytes: Uint8Array; antes: Record<string, string | null>; linhas_mantidas: number[] }

export function nomeArquivoGerado(original: string, linhas: number): string {
  return original.replace(/\.xlsx$/i, "") + `_sncf_${linhas}linhas.xlsx`;
}

const ABA = "Anúncios";
const xmlUnesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textoSi = (si: string) => [...si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlUnesc(m[1])).join("");

export function colParaNum(col: string) { let n = 0; for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
export function numParaCol(n: number) { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }

function caminhoAba(arqs: Record<string, Uint8Array>, nome: string): string {
  const wb = strFromU8(arqs["xl/workbook.xml"] ?? new Uint8Array());
  const m = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((x) => x[0]).find((t) => xmlUnesc(/\bname="([^"]*)"/.exec(t)?.[1] ?? "").trim() === nome);
  if (!m) throw new Error(`Aba "${nome}" não encontrada no arquivo original.`);
  const rid = /\br:id="([^"]+)"/.exec(m)?.[1];
  const rels = strFromU8(arqs["xl/_rels/workbook.xml.rels"] ?? new Uint8Array());
  const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((x) => x[0]).find((t) => new RegExp(`\\bId="${rid}"`).test(t));
  const alvo = rel && /\bTarget="([^"]+)"/.exec(rel)?.[1];
  if (!alvo) throw new Error(`Aba "${nome}": relação ${rid} sem destino em workbook.xml.rels.`);
  const p = alvo.startsWith("/") ? alvo.slice(1) : `xl/${alvo}`;
  if (!arqs[p]) throw new Error(`Aba "${nome}": arquivo ${p} ausente no zip.`);
  return p;
}

export function lerSharedStrings(arqs: Record<string, Uint8Array>): string[] {
  const x = arqs["xl/sharedStrings.xml"]; if (!x) return [];
  return [...strFromU8(x).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoSi(m[1]));
}
/** Todos os textos de uma aba (para conferir os valores aceitos em dropdown_options_hidden). */
export function textosDaAba(arqs: Record<string, Uint8Array>, nome: string): Set<string> {
  const ss = lerSharedStrings(arqs); const out = new Set<string>();
  const xml = strFromU8(arqs[caminhoAba(arqs, nome)]);
  for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) { const v = valorCelula(c[1], c[2] ?? "", ss); if (v != null) out.add(v.trim()); }
  return out;
}
function valorCelula(attrs: string, corpo: string, ss: string[]): string | null {
  const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
  if (t === "inlineStr") { const is = /<is>([\s\S]*?)<\/is>/.exec(corpo); return is ? textoSi(is[1]) : null; }
  const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
  if (v == null) return null;
  if (t === "s") return ss[Number(v)] ?? null;
  return xmlUnesc(v);
}
function linhaXml(xml: string, n: number): { ini: number; fim: number; txt: string } | null {
  const re = new RegExp(`<row\\b[^>]*\\br="${n}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`);
  const m = re.exec(xml); return m ? { ini: m.index, fim: m.index + m[0].length, txt: m[0] } : null;
}
function celulasDaLinha(row: string) {
  return [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ txt: m[0], attrs: m[1], corpo: m[2] ?? "", ref: /\br="([A-Z]+)(\d+)"/.exec(m[1])?.[1] ?? "" }));
}

/** Aplica as alterações e devolve o novo xlsx + os valores anteriores (chave `${mlb}|${campo}`). FAIL-LOUD. */
export function aplicarAlteracoes(orig: Uint8Array, alts: Alteracao[], valoresStatus: Set<string>, valoresRetirada: Set<string> = new Set()): Resultado {
  if (!alts.length) throw new Error("Nenhuma alteração pedida — não é possível gerar uma planilha sem anúncios.");
  const arqs = unzipSync(orig);
  const ss = lerSharedStrings(arqs);
  const path = caminhoAba(arqs, ABA);
  let xml = strFromU8(arqs[path]);
  const r1 = linhaXml(xml, 1); if (!r1) throw new Error(`Aba "${ABA}": linha 1 (chaves) ausente.`);
  const colDe = new Map<string, string>();
  for (const c of celulasDaLinha(r1.txt)) { const v = valorCelula(c.attrs, c.corpo, ss)?.trim(); if (v && !colDe.has(v)) colDe.set(v, c.ref); }
  for (const k of new Set(["ITEM_ID", ...alts.map((a) => a.campo)])) if (!colDe.has(k)) throw new Error(`Aba "${ABA}": falta a chave ${k} na linha 1. Chaves presentes: ${[...colDe.keys()].join(", ") || "(nenhuma)"}.`);
  const antes: Record<string, string | null> = {};
  const vistos = new Set<string>();
  for (const a of alts) {
    const chave = `${a.mlb}|${a.campo}`;
    if (vistos.has(chave)) throw new Error(`Alteração repetida: ${chave}.`); vistos.add(chave);
    if (!Number.isInteger(a.linha) || a.linha < 7) throw new Error(`${a.mlb}: linha da planilha inválida (${a.linha}).`);
    const row = linhaXml(xml, a.linha); if (!row) throw new Error(`${a.mlb}: linha ${a.linha} não existe na aba "${ABA}".`);
    const cels = celulasDaLinha(row.txt);
    const idCel = cels.find((c) => c.ref === colDe.get("ITEM_ID"));
    const mlbLido = idCel ? valorCelula(idCel.attrs, idCel.corpo, ss)?.trim() : null;
    if (mlbLido !== a.mlb) throw new Error(`Linha ${a.linha}: esperava o anúncio ${a.mlb}, a planilha tem ${mlbLido ?? "(vazio)"} — arquivo não corresponde à leitura.`);
    const col = colDe.get(a.campo);
    if (!col) throw new Error(`Aba "${ABA}": falta a chave ${a.campo} na linha 1. Chaves presentes: ${[...colDe.keys()].join(", ") || "(nenhuma)"}.`);
    const ref = `${col}${a.linha}`;
    let novaCel: string;
    const alvo = cels.find((c) => c.ref === col);
    const s = alvo ? /\bs="(\d+)"/.exec(alvo.attrs)?.[0] : undefined;
    const sAttr = s ? ` ${s}` : "";
    if (a.campo === "PRICE") {
      const n = Number(a.valor);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`${a.mlb}: preço inválido (${a.valor}).`);
      novaCel = `<c r="${ref}"${sAttr}><v>${n.toFixed(2)}</v></c>`;
    } else if (a.campo === "DESCRIPTION") {
      // Texto longo do catálogo: inline com xml:space para manter quebras de linha e espaços.
      const v = String(a.valor);
      if (!v.trim()) throw new Error(`${a.mlb}: descrição vazia.`);
      novaCel = `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    } else if (a.campo === "LOCAL_PICKUP") {
      const v = String(a.valor);
      if (!valoresRetirada.has(v)) throw new Error(`${a.mlb}: retirada "${v}" não está entre os valores da planilha (${[...valoresRetirada].join(", ") || "nenhum"}).`);
      const idx = ss.indexOf(v);
      novaCel = idx >= 0 ? `<c r="${ref}"${sAttr} t="s"><v>${idx}</v></c>` : `<c r="${ref}"${sAttr} t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
    } else {
      const v = String(a.valor);
      if (!valoresStatus.has(v)) throw new Error(`${a.mlb}: estado "${v}" não está entre os valores da planilha (${[...valoresStatus].join(", ")}).`);
      const idx = ss.indexOf(v);
      novaCel = idx >= 0 ? `<c r="${ref}"${sAttr} t="s"><v>${idx}</v></c>` : `<c r="${ref}"${sAttr} t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
    }
    antes[chave] = alvo ? valorCelula(alvo.attrs, alvo.corpo, ss) : null;
    let novaLinha: string;
    if (alvo) novaLinha = row.txt.replace(alvo.txt, () => novaCel);
    else {
      const n = colParaNum(col);
      const depois = cels.find((c) => colParaNum(c.ref) > n);
      if (row.txt.endsWith("/>")) novaLinha = row.txt.replace(/\/>$/, () => `>${novaCel}</row>`);
      else novaLinha = depois ? row.txt.replace(depois.txt, () => novaCel + depois.txt) : row.txt.replace(/<\/row>$/, () => `${novaCel}</row>`);
    }
    xml = xml.slice(0, row.ini) + novaLinha + xml.slice(row.fim);
  }
  const linhas_mantidas = [...new Set(alts.map((a) => a.linha))].sort((a, b) => a - b);
  const manter = new Set(linhas_mantidas);
  xml = xml.replace(/<row\b([^>]*?)(?:\/>|>[\s\S]*?<\/row>)/g, (row, attrs: string) => {
    const n = Number(/\br="(\d+)"/.exec(attrs)?.[1]);
    if (!Number.isInteger(n) || n < 1) throw new Error('Aba "Anúncios": linha sem número válido no XML.');
    return n < 7 || manter.has(n) ? row : "";
  });
  // A dimensão cobre apenas as células restantes; não altera fórmulas, merges ou validações.
  let minCol = Infinity, maxCol = 0, minRow = Infinity, maxRow = 0;
  for (const c of xml.matchAll(/<c\b[^>]*\br="([A-Z]+)(\d+)"[^>]*>/g)) {
    const col = colParaNum(c[1]), row = Number(c[2]);
    minCol = Math.min(minCol, col); maxCol = Math.max(maxCol, col);
    minRow = Math.min(minRow, row); maxRow = Math.max(maxRow, row);
  }
  const ref = `${numParaCol(minCol)}${minRow}:${numParaCol(maxCol)}${maxRow}`;
  if (/<dimension\b/.test(xml)) xml = xml.replace(/<dimension\b[^>]*\/>/, (dim) => dim.replace(/\bref="[^"]*"/, `ref="${ref}"`));
  else xml = xml.replace(/<worksheet\b[^>]*>/, (tag) => `${tag}<dimension ref="${ref}"/>`);
  const saida: Zippable = {};
  for (const [nome, dados] of Object.entries(arqs)) saida[nome] = nome === path ? strToU8(xml) : dados;
  return { bytes: zipSync(saida, { level: 6 }), antes, linhas_mantidas };
}

/** Valores de STATUS aceitos: só "Ativo"/"Inativo", e só se aparecem em dropdown_options_hidden. */
export const STATUS_SNCF = ["Ativo", "Inativo"];
export function valoresStatusDaPlanilha(orig: Uint8Array): Set<string> {
  const arqs = unzipSync(orig);
  const t = textosDaAba(arqs, "dropdown_options_hidden");
  const ok = new Set(STATUS_SNCF.filter((v) => t.has(v)));
  if (!ok.size) throw new Error(`A aba dropdown_options_hidden não traz "Ativo"/"Inativo"; valores encontrados: ${[...t].slice(0, 30).join(", ")}.`);
  return ok;
}

/** Valores de LOCAL_PICKUP aceitos: só "Não aceito", e só se aparece em dropdown_options_hidden. */
export const RETIRADA_NAO_ACEITA = "Não aceito";
export function valoresRetiradaDaPlanilha(orig: Uint8Array): Set<string> {
  const t = textosDaAba(unzipSync(orig), "dropdown_options_hidden");
  if (!t.has(RETIRADA_NAO_ACEITA)) throw new Error(`A aba dropdown_options_hidden não traz "${RETIRADA_NAO_ACEITA}"; valores encontrados: ${[...t].slice(0, 30).join(", ")}.`);
  return new Set([RETIRADA_NAO_ACEITA]);
}

/** Lê os valores atuais de algumas chaves nas linhas indicadas (conferindo o MLB). Chave ausente → null. */
export function lerValores(orig: Uint8Array, linhas: { mlb: string; linha: number }[], chaves: string[]): Map<string, Record<string, string | null>> {
  const arqs = unzipSync(orig);
  const ss = lerSharedStrings(arqs);
  const xml = strFromU8(arqs[caminhoAba(arqs, ABA)]);
  const r1 = linhaXml(xml, 1); if (!r1) throw new Error(`Aba "${ABA}": linha 1 (chaves) ausente.`);
  const colDe = new Map<string, string>();
  for (const c of celulasDaLinha(r1.txt)) { const v = valorCelula(c.attrs, c.corpo, ss)?.trim(); if (v && !colDe.has(v)) colDe.set(v, c.ref); }
  if (!colDe.has("ITEM_ID")) throw new Error(`Aba "${ABA}": falta a chave ITEM_ID na linha 1.`);
  const out = new Map<string, Record<string, string | null>>();
  for (const l of linhas) {
    const row = linhaXml(xml, l.linha); if (!row) throw new Error(`${l.mlb}: linha ${l.linha} não existe na aba "${ABA}".`);
    const cels = celulasDaLinha(row.txt);
    const val = (col?: string) => { const c = col ? cels.find((x) => x.ref === col) : undefined; return c ? valorCelula(c.attrs, c.corpo, ss) : null; };
    if (val(colDe.get("ITEM_ID"))?.trim() !== l.mlb) throw new Error(`Linha ${l.linha}: esperava o anúncio ${l.mlb} — arquivo não corresponde à leitura.`);
    out.set(l.mlb, Object.fromEntries(chaves.map((k) => [k, colDe.has(k) ? val(colDe.get(k)) : null])));
  }
  return out;
}
export function chavesDaPlanilha(orig: Uint8Array): Set<string> {
  const arqs = unzipSync(orig); const ss = lerSharedStrings(arqs);
  const r1 = linhaXml(strFromU8(arqs[caminhoAba(arqs, ABA)]), 1);
  return new Set(r1 ? celulasDaLinha(r1.txt).map((c) => valorCelula(c.attrs, c.corpo, ss)?.trim()).filter((v): v is string => !!v) : []);
}

/** Anúncios da própria planilha (linha ≥ 7): primeira linha de cada ITEM_ID, primeiro SKU entre as linhas do anúncio e valores das chaves. */
export function anunciosDaPlanilha(orig: Uint8Array, chaves: string[]): { mlb: string; linha: number; sku: string | null; valores: Record<string, string | null> }[] {
  const arqs = unzipSync(orig);
  const ss = lerSharedStrings(arqs);
  const xml = strFromU8(arqs[caminhoAba(arqs, ABA)]);
  const r1 = linhaXml(xml, 1); if (!r1) throw new Error(`Aba "${ABA}": linha 1 (chaves) ausente.`);
  const colDe = new Map<string, string>();
  for (const c of celulasDaLinha(r1.txt)) { const v = valorCelula(c.attrs, c.corpo, ss)?.trim(); if (v && !colDe.has(v)) colDe.set(v, c.ref); }
  if (!colDe.has("ITEM_ID")) throw new Error(`Aba "${ABA}": falta a chave ITEM_ID na linha 1.`);
  const vazio = (v: string | null) => v == null || v.trim() === "" || v.trim() === "-" ? null : v;
  const out = new Map<string, { mlb: string; linha: number; sku: string | null; valores: Record<string, string | null> }>();
  for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const n = Number(/\br="(\d+)"/.exec(m[1])?.[1]); if (!(n >= 7)) continue;
    const cels = celulasDaLinha(m[0]);
    const val = (k: string) => { const col = colDe.get(k); const c = col ? cels.find((x) => x.ref === col) : undefined; return c ? valorCelula(c.attrs, c.corpo, ss) : null; };
    const mlb = vazio(val("ITEM_ID"))?.trim(); if (!mlb) continue;
    const sku = vazio(val("SKU"))?.trim() ?? null;
    const atual = out.get(mlb);
    if (atual) { if (!atual.sku && sku) atual.sku = sku; continue; }
    out.set(mlb, { mlb, linha: n, sku, valores: Object.fromEntries(chaves.map((k) => [k, colDe.has(k) ? val(k) : null])) });
  }
  return [...out.values()];
}
