export type CampoCatalogo = { campo: string; importavel_planilha?: boolean | null; onde_resolver?: string | null; contexto_planilha?: boolean | null };
export type TipoComparacao = "mudanca" | "conflito" | "ja_igual" | "sem_cadastro" | "erro";
export type LinhaCatalogo = { linha: number; cod_cadastro: string; celulas: Record<string, unknown> };
// Identity/status columns may be present in the layout, but never become writable cells.
// canal_venda is derived from produto_loja (fn_produto_canal_derivado) and never written from the sheet.
export const SOMENTE_LEITURA = new Set(["cod_cadastro", "sku", "ean", "dun", "fase", "ativo", "canal_venda"]);
export function somenteLeitura(campo: string) {
  return campo.startsWith("_") || SOMENTE_LEITURA.has(campo);
}
export function normalizarCodigo(v: unknown): string {
  const s = String(v ?? "").trim();
  return /^\d{1,5}$/.test(s) ? s.padStart(5, "0") : s;
}
export function vazio(v: unknown) { return v == null || (typeof v === "string" && !v.trim()); }
export function slugCabecalhoCatalogo(v: unknown): string {
  const texto = String(v ?? '').trim();
  return slugPorRotulo(texto) ?? texto;
}
/** Catalog v2 columns the team created by label only (row 4, no slug in row 3); literal headers: "Nome Comercial - Meli.", "Agrupamento Meli", "Descrição Tecnica", "Descrição Comercial". */
export function slugPorRotulo(v: unknown): string | null {
  const n = String(v ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s*[-–—]\s*/g, ' ').replace(/[.:]+$/, '').replace(/\s+/g, ' ').trim();
  if (/^caracteres\s*[-–—]/i.test(String(v ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) return `_${n.replace(/\W+/g, '_')}`;
  if (/^nome cor (?:shopee|shoope)(?:\s*\([^)]*\))?$/.test(n)) return 'cor_shopee';
  if (n === 'meta descricao') return 'meta_descricao';
  if (n.startsWith('nome comercial meli')) return 'nome_comercial_ml';
  if (n === 'agrupamento meli') return 'agrupamento_meli';
  if (n === 'descricao tecnica') return 'descricao_tecnica';
  if (n === 'descricao comercial') return 'descricao_produto';
  return null;
}
/** Resolve machine slugs and human labels without depending on column positions. */
export function mapearCabecalhosCatalogo(slugsBrutos: unknown[], rotulos: unknown[][]): string[] {
  const slugs = slugsBrutos.map(slugCabecalhoCatalogo);
  const largura = Math.max(slugs.length, ...rotulos.map(r => r.length));
  for (let c = 0; c < largura; c++) {
    for (const linha of rotulos) {
      const slug = slugPorRotulo(linha[c]);
      if (!slug) continue;
      slugs.forEach((s, i) => { if (i !== c && s === slug) slugs[i] = `_${slug}_anterior`; });
      slugs[c] = slug;
    }
  }
  return Array.from({ length: slugs.length }, (_, i) => slugs[i] ?? '');
}
/** Long texts keep their line breaks (only \r\n → \n and the outer trim). */
export const CAMPOS_TEXTO_LONGO = new Set(['descricao_tecnica']);
export const TIPO_TEXTO_LONGO = 'texto_longo';
// Commercial description is stored verbatim; cleanup belongs only to destination exports.
export const TIPO_TEXTO_INTEGRAL = 'texto_integral';
/** Agrupamento Meli accepts only Sim/Não (any case, with or without accent); anything else is a row error. */
export function analisarAgrupamentoMeli(base: unknown, planilha: unknown, sistema: unknown, linha: number) {
  const t = String(planilha ?? '').trim();
  const n = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (t && n !== 'sim' && n !== 'nao') {
    const celula = analisarCelula(base, null, sistema, 'boolean');
    return { ...celula, valor_planilha: t, tipo: 'erro' as const, erro: `Linha ${linha}: Agrupamento Meli aceita só Sim ou Não (veio "${t}").` };
  }
  return analisarCelula(base, planilha, sistema, 'boolean');
}
export function analisarNomeMeli(base: unknown, planilha: unknown, sistema: unknown, linha: number) {
  const n = Array.from(String(planilha ?? '').trim()).length;
  const celula = analisarCelula(base, planilha, sistema, 'text');
  return n > 60 ? { ...celula, tipo: 'erro' as const, erro: `Linha ${linha}: Nome comercial Meli tem ${n} caracteres (máximo 60); o valor não foi truncado.` } : celula;
}
/** Only cor_shopee treats a present blank cell as a request to clear the value. */
export function analisarCorShopee(base: unknown, planilha: unknown, sistema: unknown, linha: number) {
  const celula = analisarCelula(base, planilha, sistema, 'text');
  const n = Array.from(String(planilha ?? '').trim()).length;
  if (n > 30) return { ...celula, tipo: 'erro' as const, erro: `Linha ${linha}: Nome Cor - Shopee com ${n} caracteres (máx. 30)` };
  if (celula.valor_planilha == null) {
    const tipo = celula.valor_base == null ? null : celula.valor_sistema == null ? 'ja_igual' as const : celula.valor_sistema === celula.valor_base ? 'mudanca' as const : 'conflito' as const;
    return { ...celula, tipo };
  }
  return celula;
}
export type ColunaProduto = { type?: string; format?: string };
export function tiposColunasProduto(schema: { definitions?: Record<string, { properties?: Record<string, ColunaProduto> }> }): Record<string, string> {
  const propriedades = schema.definitions?.sncf_produtos?.properties;
  if (!propriedades || !Object.keys(propriedades).length) throw new Error("Metadados dos tipos de sncf_produtos indisponíveis.");
  return Object.fromEntries(Object.entries(propriedades).map(([campo, coluna]) => [campo, coluna.format ?? coluna.type ?? "text"]));
}
export function normalizarValor(v: unknown, tipoColuna = "text"): string | null {
  if (vazio(v)) return null;
  if (tipoColuna === TIPO_TEXTO_INTEGRAL) return String(v);
  if (tipoColuna === TIPO_TEXTO_LONGO) return String(v).replace(/\r\n?/g, "\n").trim();
  const texto = String(v).trim().replace(/\s+/g, " ");
  if (["boolean", "bool"].includes(tipoColuna)) {
    const booleano = texto.toLocaleLowerCase("pt-BR");
    if (["sim", "s", "true", "1", "verdadeiro"].includes(booleano)) return "true";
    if (["não", "nao", "n", "false", "0", "falso"].includes(booleano)) return "false";
    throw new Error(`Valor booleano inválido: ${texto}.`);
  }
  if (["numeric", "decimal", "integer", "smallint", "bigint", "int2", "int4", "int8", "number", "real", "double precision"].includes(tipoColuna)) {
    const partes = /^([+-]?)(\d+)(?:[.,](\d*))?(?:e([+-]?\d+))?$/i.exec(texto);
    if (!partes) throw new Error(`Valor numérico inválido: ${texto}.`);
    const expoente = Number(partes[4] ?? 0);
    if (!Number.isSafeInteger(expoente) || Math.abs(expoente) > 1000) throw new Error(`Expoente numérico inválido: ${texto}.`);
    const digitos = partes[2] + (partes[3] ?? "");
    const ponto = partes[2].length + expoente;
    const inteiro = (ponto <= 0 ? "0" : digitos.slice(0, ponto).padEnd(ponto, "0")).replace(/^0+(?=\d)/, "");
    const fracao = (ponto < 0 ? "0".repeat(-ponto) + digitos : digitos.slice(ponto)).replace(/0+$/, "");
    const valor = inteiro + (fracao ? `.${fracao}` : "");
    return partes[1] === "-" && valor !== "0" ? `-${valor}` : valor;
  }
  return texto;
}
export function compararCelula(base: unknown, planilha: unknown, sistema: unknown, tipoColuna = "text"): TipoComparacao | null {
  const p = normalizarValor(planilha, tipoColuna), b = normalizarValor(base, tipoColuna), s = normalizarValor(sistema, tipoColuna);
  if (p == null || p === b) return null;
  if (s === p) return "ja_igual";
  return s === b ? "mudanca" : "conflito";
}
// Only normalization/comparison belongs in this boundary; database failures must propagate.
export function analisarCelula(base: unknown, planilha: unknown, sistema: unknown, tipoColuna = "text") {
  try {
    const valor_base = normalizarValor(base, tipoColuna);
    const valor_planilha = normalizarValor(planilha, tipoColuna);
    const valor_sistema = normalizarValor(sistema, tipoColuna);
    return { valor_base, valor_planilha, valor_sistema, tipo: compararCelula(valor_base, valor_planilha, valor_sistema, tipoColuna), erro: null };
  } catch (e) {
    return {
      valor_base: base ?? null,
      valor_planilha: planilha ?? null,
      valor_sistema: sistema ?? null,
      tipo: "erro" as const,
      erro: e instanceof Error ? e.message : String(e),
    };
  }
}
export function donoCampo(campo: CampoCatalogo): "operacoes" | "produto" {
  // The four fiscal fields are routed by the current field matrix. Other SNCF fields
  // (identity, quantities etc.) must not silently become Operations' remit.
  return campo.onde_resolver === "SNCF" && ["ncm", "cest", "origem_fisc", "origem_prod"].includes(campo.campo) ? "operacoes" : "produto";
}
export const DONO_CONSULTA = "sistema · consulta";
export const AVISO_DESCRICAO = "Meta descrição ainda não é gravada pela v2";
// Commercial description follows the existing Product comparison/application path.
export const CAMPOS_TEXTO_V2 = ["meta_descricao"];
/** Columns of the catalog sheet that are read but never compared nor written. Loja columns are compared separately (lojas.ts). */
export function colunasNaoComparadas(slugs: string[], donos: unknown[], v2: boolean) {
  const ignorar = new Set<string>(), avisos: string[] = [];
  slugs.forEach((s, i) => {
    if (!s) return;
    if (String(donos[i] ?? "").trim().toLocaleLowerCase("pt-BR") === DONO_CONSULTA) ignorar.add(s);
    if (v2 && CAMPOS_TEXTO_V2.includes(s)) ignorar.add(s);
  });
  if (v2 && slugs.some(s => CAMPOS_TEXTO_V2.includes(s))) avisos.push(AVISO_DESCRICAO);
  return { ignorar, avisos };
}
export function validarSlugs(slugs: string[], ficha: CampoCatalogo[], colunasProduto: string[] = [], naoComparadas: Set<string> = new Set(), colunasLoja: Set<string> = new Set()) {
  const camposFicha = new Set(ficha.map(f => f.campo));
  const conhecidos = new Set([...camposFicha, ...SOMENTE_LEITURA, ...colunasProduto, ...colunasLoja]);
  const colunasIgnoradas: string[] = [];
  if (!slugs.includes("cod_cadastro")) throw new Error("Layout quebrado: linha 3 sem cod_cadastro.");
  const vistos = new Set<string>();
  for (const s of slugs.filter(Boolean)) {
    if (!s.startsWith("_") && !naoComparadas.has(s) && !conhecidos.has(s)) throw new Error(`Layout quebrado: slug desconhecido ${s}.`);
    if (vistos.has(s)) throw new Error(`Layout quebrado: slug duplicado ${s}.`);
    vistos.add(s);
    if (!colunasLoja.has(s) && (somenteLeitura(s) || naoComparadas.has(s) || !camposFicha.has(s))) colunasIgnoradas.push(s);
  }
  return { colunas_ignoradas: colunasIgnoradas };
}
/** v2 rows whose code has no product only feed birth proposals; v1 keeps the sem_cadastro cell. */
export function linhaSoNascimento(temProduto: boolean, v2: boolean, cod: string) { return !temProduto && v2 && !!cod; }
