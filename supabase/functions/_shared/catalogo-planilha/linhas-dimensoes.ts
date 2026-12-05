import { ultimaLinhaComValor } from './leitura-lotes.ts';

export const CAMPOS_DIMENSAO = ['cor', 'cor_nome', 'colecao', 'grupo'] as const;
type Celula = { v?: unknown } | undefined;
type Aba = Record<string, unknown>;

const colunaLetra = (c: number) => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const valor = (ws: Aba, c: number, r: number) => (ws[`${colunaLetra(c)}${r + 1}`] as Celula)?.v;

/**
 * Reads only cod_cadastro + dimension columns, from row 5 to the last row with a value.
 * Never walks the declared `!ref`: a sheet declaring ~1M rows killed the worker.
 */
export function linhasDimensoes(ws: Aba): { cod: unknown; campos: Partial<Record<typeof CAMPOS_DIMENSAO[number], unknown>> }[] {
  const ultima = ultimaLinhaComValor(ws, 4);
  // Header slugs live on row 3 (index 2); scan only cells that exist in that row.
  const slugs = new Map<string, number>();
  for (const k of Object.keys(ws)) {
    const m = /^([A-Z]+)3$/.exec(k); if (!m) continue;
    const s = String((ws[k] as Celula)?.v ?? '').trim();
    const c = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    if (s && !slugs.has(s)) slugs.set(s, c);
  }
  const cCod = slugs.get('cod_cadastro');
  const out = [];
  for (let r = 4; r <= ultima; r++) {
    const campos: Partial<Record<typeof CAMPOS_DIMENSAO[number], unknown>> = {};
    let algum = false;
    for (const campo of CAMPOS_DIMENSAO) {
      const c = slugs.get(campo); if (c === undefined) continue;
      const v = valor(ws, c, r); if (v !== undefined && v !== null) { campos[campo] = v; algum = true; }
    }
    if (algum) out.push({ cod: cCod === undefined ? undefined : valor(ws, cCod, r), campos });
  }
  return out;
}
