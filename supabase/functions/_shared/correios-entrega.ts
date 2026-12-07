export interface ServicoCorreios {
  servico: string;
  codigo_servico: string;
  rotulo: string;
  modo: string;
  expresso: boolean;
  hora_limite: string | null;
  ordem: number;
}

export function relogioSP(agora = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(agora);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return { data: `${p("year")}-${p("month")}-${p("day")}`, hora: `${p("hour")}:${p("minute")}:${p("second")}` };
}

export function somarDias(data: string, dias: number) {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export const diaUtil = (data: string, feriados: ReadonlySet<string> = new Set()) => {
  const dia = new Date(`${data}T12:00:00Z`).getUTCDay();
  return dia !== 0 && dia !== 6 && !feriados.has(data);
};
export function somarDiasUteis(data: string, dias: number, feriados: ReadonlySet<string> = new Set()) {
  let resultado = data;
  for (let n = 0; n < dias;) {
    resultado = somarDias(resultado, 1);
    if (diaUtil(resultado, feriados)) n++;
  }
  return resultado;
}
/** `manuseio` = dias úteis de manuseio do CD antes da postagem (centro_distribuicao.dias_manuseio_postagem). */
export function dataPostagem(corte: string | null, agora = new Date(), feriados: ReadonlySet<string> = new Set(), manuseio = 0) {
  const sp = relogioSP(agora);
  const base = diaUtil(sp.data, feriados) && (!corte || sp.hora < corte.slice(0, 5) + ":00") ? sp.data : somarDiasUteis(sp.data, 1, feriados);
  const dias = Number.isFinite(manuseio) && manuseio > 0 ? Math.floor(manuseio) : 0;
  return dias > 0 ? somarDiasUteis(base, dias, feriados) : base;
}

interface ConsultaFeriados extends PromiseLike<{ data: { data: string }[] | null; error: { message: string } | null }> {
  gte(coluna: string, valor: string): ConsultaFeriados;
  lte(coluna: string, valor: string): ConsultaFeriados;
  eq(coluna: string, valor: string): ConsultaFeriados;
}
export interface ClienteFeriados { from(tabela: string): { select(colunas: string): ConsultaFeriados } }

/** Uma leitura de cada calendário por cotação; o mesmo conjunto serve à postagem e à reserva. */
export async function carregarFeriados(sb: ClienteFeriados, centro: string | null, agora = new Date()): Promise<Set<string>> {
  const inicio = relogioSP(agora).data;
  const fim = somarDias(inicio, 60);
  const nacionais = sb.from("feriado_nacional").select("data").gte("data", inicio).lte("data", fim);
  const locais = centro ? sb.from("feriado_local").select("data").eq("centro_codigo", centro).gte("data", inicio).lte("data", fim) : null;
  const [nacional, local] = await Promise.all([nacionais, locais]);
  if (nacional.error) throw new Error(`feriado_nacional: ${nacional.error.message}`);
  if (local?.error) throw new Error(`feriado_local: ${local.error.message}`);
  return new Set([...(nacional.data ?? []), ...(local?.data ?? [])].map((f) => f.data));
}
export function erroHoraLimite(limite: string | null, agora = new Date()) {
  if (!limite || relogioSP(agora).hora < limite.slice(0, 5) + ":00") return null;
  return `Disponível só até ${limite.slice(0, 5)}`;
}
export function dataApi(data: string) { return data.split("-").reverse().join("-"); }
export function eventoRecusado(erro: unknown) {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  return !/PRZ-008|ERP-006/.test(mensagem) && /dtEvento|data.*evento/i.test(mensagem);
}
export function lerDataMaxima(valor: unknown): string | null {
  const s = String(valor ?? "");
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
export function servicosDaOrigem(servicos: ServicoCorreios[], origem: string, siteSp: string) {
  const dig = (s: string) => s.replace(/\D/g, "");
  return servicos.filter((s) => !s.expresso || dig(origem) === dig(siteSp));
}
export function precoClienteCorreios(custo: number, expresso: boolean, maisBarato: number | null, p: { acrescimo_pct: number; acrescimo_rs: number; gratis_no_mais_barato: boolean }) {
  const gratis = !expresso && p.gratis_no_mais_barato && custo === maisBarato;
  return { gratis, cobrado: gratis ? 0 : Math.round((custo * (1 + Number(p.acrescimo_pct) / 100) + Number(p.acrescimo_rs)) * 100) / 100 };
}