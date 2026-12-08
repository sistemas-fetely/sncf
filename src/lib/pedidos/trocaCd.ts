export interface DestinoTrocaCd {
  codigo: string;
  rotulo: string;
}

export interface TrocaCdAndamento {
  id: string;
  de: string;
  para: string;
  motivo: string | null;
  iniciada_em: string | null;
  nf_numero: string | number | null;
  nf_prazo_cancelamento: string | null;
  pendente_nf: boolean;
  pendente_xpm: boolean;
  xpm_cancelada_em: string | null;
  bling_pedido_numero: string | number | null;
  ultimo_erro: string | null;
  pode_desistir: boolean;
}

export interface EstadoTrocaCd {
  pode: boolean;
  motivo_bloqueio: string | null;
  cd_atual: string | null;
  destinos: DestinoTrocaCd[];
  desceu: boolean;
  nf_numero: string | number | null;
  nf_prazo_cancelamento: string | null;
  xpm: unknown;
  bling_pedido_numero: string | number | null;
  venda_direta: boolean;
  troca: TrocaCdAndamento | null;
}

export interface ResultadoTrocaCd {
  status?: string;
  de?: string | null;
  para?: string | null;
  pendente_nf?: boolean;
  pendente_xpm?: boolean;
  nf_numero?: string | number | null;
  nf_prazo_cancelamento?: string | null;
  ok?: boolean;
  erro?: string;
}

const dataHoraPrazo = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "America/Sao_Paulo",
});

export function formatarPrazoTrocaCd(valor: string | null | undefined): string {
  if (!valor) return "prazo não informado";
  const data = new Date(valor);
  if (!Number.isFinite(data.getTime())) return "prazo não informado";
  const partes = dataHoraPrazo.formatToParts(data);
  const parte = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? "";
  return `${parte("day")}/${parte("month")} ${parte("hour")}:${parte("minute")}`;
}

export function prazoTrocaCdUrgente(valor: string | null | undefined, agora = Date.now()): boolean {
  if (!valor) return false;
  const prazo = new Date(valor).getTime();
  return Number.isFinite(prazo) && prazo - agora < 3 * 60 * 60 * 1000;
}

export function avisosPosDescidaTrocaCd(estado: Pick<EstadoTrocaCd, "desceu" | "bling_pedido_numero" | "nf_numero" | "nf_prazo_cancelamento" | "xpm">): string[] {
  if (!estado.desceu) return [];
  const avisos: string[] = [];
  if (estado.bling_pedido_numero != null) avisos.push(`O pedido Bling nº ${estado.bling_pedido_numero} será cancelado`);
  if (estado.nf_numero != null) {
    avisos.push(`A NF ${estado.nf_numero} precisa ser cancelada no Bling${estado.nf_prazo_cancelamento ? ` até ${formatarPrazoTrocaCd(estado.nf_prazo_cancelamento)}` : ""}`);
  }
  if (estado.xpm) avisos.push("O pedido precisa ser cancelado na XPM");
  return avisos;
}

export function mensagemResultadoTrocaCd(resultado: ResultadoTrocaCd, destinoFallback?: string): string | null {
  if (resultado.status === "em_andamento") return "Troca iniciada — faltam pendências";
  if (resultado.status === "concluida") return `Troca concluída: pedido vai descer em ${resultado.para ?? destinoFallback ?? "o CD novo"}`;
  return null;
}

export function ehTrocaCdEmAndamento(atencaoNivel: string | null | undefined, atencaoMotivo: string | null | undefined): boolean {
  return atencaoNivel === "pausa" && (atencaoMotivo ?? "").startsWith("Troca de CD em andamento");
}
