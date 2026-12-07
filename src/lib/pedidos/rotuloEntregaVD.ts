import { rotuloServico, type ServicoCorreios } from "@/hooks/pedidos/useServicosCorreios";

/** RASTREIO-TRANSPORTADORA-VD: modal transportadora vira "<nome> · <serviço>"; null = usar o rótulo de sempre. */
export function rotuloTransportadoraVD(servicos: ServicoCorreios[], nome: string | null | undefined, servico: string | null | undefined) {
  const n = nome?.trim() || null;
  const s = servico?.trim() || null;
  const sRot = s ? (servicos.some((x) => x.modo === s.toLowerCase() || x.servico === s.toLowerCase()) ? rotuloServico(servicos, s.toLowerCase()) : s) : null;
  if (!sRot) return n ?? "Transportadora";
  return `${n ?? "Transportadora"} · ${sRot}`;
}
