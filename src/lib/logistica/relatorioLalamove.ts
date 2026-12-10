/**
 * Leitura do relatório de corridas da Lalamove (xlsx exportado do app, aba "Brazil").
 * Pura e testada: recebe as linhas da planilha (matriz de células) e devolve corridas prontas
 * para `fn_corrida_importar`. Sinal dos componentes: custo positivo, desconto negativo.
 */

export type Celula = string | number | boolean | Date | null | undefined;

export interface CorridaLida {
  codigo_externo: string;
  status: "concluida" | "cancelada";
  criada_em: string;
  coleta_em: string | null;
  concluida_em: string | null;
  cancelada_em: string | null;
  veiculo: string | null;
  cidade: string | null;
  origem_endereco: string | null;
  destino_endereco: string | null;
  destino_cep: string | null;
  distancia_km: number | null;
  paradas: number | null;
  valor_total: number;
  componentes: Record<string, number>;
  observacao: string | null;
  linha_original: Record<string, string | number | null>;
}

export interface RelatorioLido {
  periodo: { ini: string; fim: string } | null;
  corridas: CorridaLida[];
  ignoradas: { linha: number; motivo: string }[];
  erros: string[];
}

const norm = (s: Celula) =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
const texto = (v: Celula) => {
  const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v).trim();
  return s === "" ? null : s;
};

/** Número em formato BR ou US, com ou sem "R$". */
export function lerNumero(v: Celula): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/R\$|BRL|km/gi, "").replace(/\s/g, "");
  if (s === "" || s === "-") return null;
  const neg = /^\(.*\)$/.test(s);
  s = s.replace(/[()]/g, "");
  const ultV = s.lastIndexOf(","), ultP = s.lastIndexOf(".");
  if (ultV >= 0 && ultP >= 0) s = ultV > ultP ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (ultV >= 0) s = s.replace(",", ".");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Data/hora local de São Paulo em ISO com -03:00. Aceita serial do Excel, Date, ISO e dd/mm/aaaa. */
export function lerDataHora(v: Celula): string | null {
  if (v == null || v === "") return null;
  let a: number, m: number, d: number, h = 0, mi = 0, se = 0;
  if (v instanceof Date) {
    a = v.getFullYear(); m = v.getMonth() + 1; d = v.getDate(); h = v.getHours(); mi = v.getMinutes(); se = v.getSeconds();
  } else if (typeof v === "number") {
    const ms = Math.round((v - 25569) * 86400000);
    const u = new Date(ms);
    a = u.getUTCFullYear(); m = u.getUTCMonth() + 1; d = u.getUTCDate(); h = u.getUTCHours(); mi = u.getUTCMinutes(); se = u.getUTCSeconds();
  } else {
    const s = String(v).trim();
    let r = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (r) { a = +r[1]; m = +r[2]; d = +r[3]; h = +(r[4] ?? 0); mi = +(r[5] ?? 0); se = +(r[6] ?? 0); }
    else {
      r = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (!r) return null;
      d = +r[1]; m = +r[2]; a = +r[3]; h = +(r[4] ?? 0); mi = +(r[5] ?? 0); se = +(r[6] ?? 0);
    }
  }
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return `${a}-${pad(m)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}-03:00`;
}

/** CEP de 8 dígitos dentro do texto do endereço: "04516-010", "04516,010", "04516 010" ou "04516010". */
export function extrairCep(endereco: string | null): string | null {
  if (!endereco) return null;
  const sep = [...endereco.matchAll(/(?<!\d)(\d{5})\s*[-,.]\s*(\d{3})(?!\d)/g)];
  if (sep.length) { const u = sep[sep.length - 1]; return u[1] + u[2]; }
  const junto = [...endereco.matchAll(/(?<!\d)(\d{8})(?!\d)/g)];
  if (junto.length) return junto[junto.length - 1][1];
  return null;
}

// Componentes de preço: chave → como reconhecer o cabeçalho e se é desconto.
const COMPONENTES: { chave: string; re: RegExp; sinal: "custo" | "desconto" | "livre" }[] = [
  { chave: "delivery_fee", re: /^DELIVERY FEE/, sinal: "custo" },
  { chave: "starting_price", re: /^(STARTING PRICE|BASE FARE|BASE PRICE)/, sinal: "custo" },
  { chave: "extra_mileage", re: /^EXTRA (MILEAGE|DISTANCE)/, sinal: "custo" },
  { chave: "coupon", re: /COUPON|CUPOM/, sinal: "desconto" },
  { chave: "priority_fee", re: /^PRIORITY FEE|^TIP/, sinal: "custo" },
  { chave: "surcharge_fee", re: /^SURCHARGE/, sinal: "custo" },
  { chave: "saver_discount", re: /SAVER/, sinal: "desconto" },
  { chave: "add_on_fee", re: /^ADD[- ]?ON/, sinal: "custo" },
  { chave: "additional_stop_fee", re: /^ADDITIONAL STOP/, sinal: "custo" },
  { chave: "price_adjustment_cs", re: /^PRICE ADJUSTMENT/, sinal: "livre" },
  { chave: "booking_fee", re: /^BOOKING FEE/, sinal: "custo" },
  { chave: "time_fee", re: /^(TIME FEE|WAITING)/, sinal: "custo" },
  { chave: "cancellation_fee", re: /^CANCEL+ATION FEE/, sinal: "custo" },
  { chave: "special_service", re: /^SPECIAL SERVICE/, sinal: "custo" },
  { chave: "premium_fee", re: /^PREMIUM FEE/, sinal: "custo" },
  { chave: "large_package_fee", re: /^LARGE PACKAGE/, sinal: "custo" },
  { chave: "vehicle_spec_fee", re: /^VEHICLE SPECIFICATION/, sinal: "custo" },
  { chave: "goods_protection", re: /GOODS PROTECTION/, sinal: "custo" },
  { chave: "user_fee", re: /^USER'?S FEE/, sinal: "custo" },
];

const CAMPOS: Record<string, RegExp> = {
  codigo: /^ORDER ID$/,
  status: /^(ORDER )?STATUS$/,
  criada: /^(ORDER (CREATED |CREATION |PLACED )?(TIME|DATE)|CREATED (TIME|AT|DATE)|ORDER DATE ?(&|AND)? ?TIME)/,
  coleta: /^PICK ?UP (TIME|DATE)/,
  concluida: /^(COMPLET(ED|ION) (TIME|DATE|AT)|DELIVERED (TIME|AT))/,
  cancelada: /^CANCEL+ED (TIME|DATE|AT)/,
  veiculo: /^(SERVICE TYPE|VEHICLE( TYPE)?)$/,
  cidade: /^(ORDER )?CITY$/,
  origem: /^(PICK[- ]?UP (ADDRESS(ES)?|LOCATIONS?)|ORIGIN|STOP 1|FROM)/,
  destino: /^(DROP[- ]?OFF (ADDRESS(ES)?|LOCATIONS?)|DESTINATION|STOP 2|TO)$|^DROP[- ]?OFF|^MID[- ]?STOP ?\/ ?DROP[- ]?OFF/,
  distancia: /^(DISTANCE|TOTAL DISTANCE)/,
  paradas: /^(NUMBER OF STOPS|NO\.? OF STOPS|STOPS|TOTAL STOPS)/,
  total: /^(FINAL CHARGE|TOTAL (PRICE|AMOUNT|FEE|COST)|ORDER AMOUNT|TOTAL)/,
  remark: /REMARK/,
};

function lerPeriodo(linhas: Celula[][]): { ini: string; fim: string } | null {
  for (const l of linhas.slice(0, 30)) {
    const i = l.findIndex((c) => /DATE RANGE/.test(norm(c)));
    if (i < 0) continue;
    const candidatos = [String(l[i] ?? "").replace(/.*date range\s*:?/i, ""), ...l.slice(i + 1).map((c) => (c instanceof Date ? lerDataHora(c) ?? "" : String(c ?? "")))].join(" ");
    const datas = [...candidatos.matchAll(/(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4})/g)].map((r) => lerDataHora(r[1]));
    if (datas.length >= 2 && datas[0] && datas[1]) return { ini: datas[0].slice(0, 10), fim: datas[1].slice(0, 10) };
  }
  return null;
}

export function lerRelatorioLalamove(linhas: Celula[][]): RelatorioLido {
  const erros: string[] = [];
  const ignoradas: { linha: number; motivo: string }[] = [];
  const corridas: CorridaLida[] = [];
  const periodo = lerPeriodo(linhas);
  const ih = linhas.findIndex((l) => norm(l?.[0]).startsWith("ORDER ID"));
  if (ih < 0) return { periodo, corridas, ignoradas, erros: ["Cabeçalho não encontrado: nenhuma linha começa com \"ORDER ID\"."] };
  if (!periodo) erros.push("Período (\"Date Range\") não encontrado no topo do arquivo.");

  const cab = linhas[ih].map(norm);
  const col: Record<string, number> = {};
  for (const [campo, re] of Object.entries(CAMPOS)) {
    const i = cab.findIndex((h, k) => re.test(h) && !Object.values(col).includes(k));
    if (i >= 0) col[campo] = i;
  }
  const comps: { chave: string; i: number; sinal: string }[] = [];
  cab.forEach((h, i) => {
    if (Object.values(col).includes(i) && i !== col.total) return;
    if (/^SPECIAL REQUESTS? ITEMS?$/.test(h)) return; // texto (itens pedidos), não é valor
    if (/^SPECIAL REQUEST/.test(h)) {
      const sufixo = h.replace(/^SPECIAL REQUESTS?/, "").replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();
      comps.push({ chave: sufixo ? `special_request_${sufixo}` : "special_request", i, sinal: "custo" });
      return;
    }
    const c = COMPONENTES.find((x) => x.re.test(h));
    if (c && i !== col.total) comps.push({ chave: c.chave, i, sinal: c.sinal });
  });
  // Relatório real ("FINAL CHARGE"): custo vem negativo, desconto positivo.
  const custoNegativo = col.total != null && /^FINAL CHARGE/.test(cab[col.total]);
  for (const obrig of ["codigo", "status", "criada", "total"]) {
    if (col[obrig] == null) erros.push(`Coluna obrigatória não encontrada: ${obrig}.`);
  }
  if (erros.some((e) => e.startsWith("Coluna"))) return { periodo, corridas, ignoradas, erros };

  for (let r = ih + 1; r < linhas.length; r++) {
    const l = linhas[r] ?? [];
    const nLinha = r + 1;
    if (l.every((c) => c == null || String(c).trim() === "")) continue;
    const bruto = l[col.codigo];
    const codigo = typeof bruto === "number" ? BigInt(Math.round(bruto)).toString() : String(bruto ?? "").trim().replace(/^#/, "");
    if (!/^[A-Za-z0-9-]{6,}$/.test(codigo) || !/\d/.test(codigo)) { ignoradas.push({ linha: nLinha, motivo: "rodapé/sem código" }); continue; }
    const st = norm(l[col.status]);
    const status = /CANCEL/.test(st) ? "cancelada" : /COMPLET|CONCLU|DELIVERED|FINISH/.test(st) ? "concluida" : null;
    if (!status) { ignoradas.push({ linha: nLinha, motivo: `status "${texto(l[col.status]) ?? ""}"` }); continue; }
    const criada = lerDataHora(l[col.criada]);
    if (!criada) { ignoradas.push({ linha: nLinha, motivo: "sem data da corrida" }); continue; }
    const componentes: Record<string, number> = {};
    for (const c of comps) {
      const v = lerNumero(l[c.i]);
      if (v == null || v === 0) continue;
      const val = c.sinal === "desconto" ? -Math.abs(v) : c.sinal === "custo" ? Math.abs(v) : custoNegativo ? -v : v;
      componentes[c.chave] = Math.round(((componentes[c.chave] ?? 0) + val) * 100) / 100;
    }
    const destino = col.destino != null ? texto(l[col.destino]) : null;
    const original: Record<string, string | number | null> = {};
    linhas[ih].forEach((h, i) => {
      const k = String(h ?? "").trim();
      if (!k) return;
      const v = l[i];
      original[k] = v == null ? null : v instanceof Date ? v.toISOString() : typeof v === "number" ? v : String(v);
    });
    corridas.push({
      codigo_externo: codigo,
      status,
      criada_em: criada,
      coleta_em: col.coleta != null ? lerDataHora(l[col.coleta]) : null,
      concluida_em: status === "concluida" && col.concluida != null ? lerDataHora(l[col.concluida]) : null,
      cancelada_em: status === "cancelada" ? (col.cancelada != null ? lerDataHora(l[col.cancelada]) : null) ?? criada : null,
      veiculo: col.veiculo != null ? texto(l[col.veiculo]) : null,
      cidade: col.cidade != null ? texto(l[col.cidade]) : null,
      origem_endereco: col.origem != null ? texto(l[col.origem]) : null,
      destino_endereco: destino,
      destino_cep: extrairCep(destino),
      distancia_km: col.distancia != null ? lerNumero(l[col.distancia]) : null,
      paradas: col.paradas != null ? (lerNumero(l[col.paradas]) ?? null) : null,
      valor_total: Math.round(Math.abs(lerNumero(l[col.total]) ?? 0) * 100) / 100,
      componentes,
      observacao: col.remark != null ? texto(l[col.remark]) : null,
      linha_original: original,
    });
  }
  const vistos = new Set<string>();
  for (const c of corridas) {
    if (vistos.has(c.codigo_externo)) erros.push(`Código repetido no arquivo: ${c.codigo_externo}.`);
    vistos.add(c.codigo_externo);
  }
  return { periodo, corridas, ignoradas, erros };
}

/** Separa as corridas do arquivo em novas × já existentes no SNCF (reimportar o mesmo arquivo dá 0 novas). */
export function separarNovas(corridas: Pick<CorridaLida, "codigo_externo">[], existentes: Iterable<string>) {
  const ja = new Set(existentes);
  const novas = corridas.filter((c) => !ja.has(c.codigo_externo));
  return { novas: novas.length, existentes: corridas.length - novas.length };
}

const colunaParaNumero = (letras: string) => [...letras].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
const numeroParaColuna = (n: number) => { let s = ""; for (let x = n + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return s; };

/**
 * A Lalamove declara `<dimension>` menor que os dados (ex.: "A1:B8" com linhas até 22) e o SheetJS confia no `!ref`.
 * Recalcula a área a partir das células existentes, só expandindo.
 */
export function corrigirAreaDaAba<T extends Record<string, unknown>>(ws: T): T {
  const ref = typeof ws["!ref"] === "string" ? (ws["!ref"] as string) : "A1:A1";
  const [ini, fim = ini] = ref.toUpperCase().split(":");
  const p = (a: string) => { const m = /^([A-Z]+)(\d+)$/.exec(a); return m ? { c: colunaParaNumero(m[1]), r: Number(m[2]) - 1 } : { c: 0, r: 0 }; };
  const s = p(ini); const e = p(fim);
  for (const k of Object.keys(ws)) {
    if (k.startsWith("!")) continue;
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    e.c = Math.max(e.c, colunaParaNumero(m[1])); e.r = Math.max(e.r, Number(m[2]) - 1);
  }
  (ws as Record<string, unknown>)["!ref"] = `${numeroParaColuna(s.c)}${s.r + 1}:${numeroParaColuna(e.c)}${e.r + 1}`;
  return ws;
}
