// MESA-SP-COLETA-IRMAOS: na coleta só aparecem caixas (guias e avulsos); irmãos com guia vivo vão na caixa do guia.
import { irmaosNaCaixa, type GrupoIrmaos } from "@/lib/pedidos/irmaosExpedicao";

/** Pedidos que viram caixa na coleta + id_externo dos irmãos que viajam em cada guia. A view decide o guia vivo. */
export function caixasColeta<T extends { id: string }>(pedidos: T[], irmaos: Map<string, GrupoIrmaos>) {
  const caixas = pedidos.filter((p) => !irmaos.get(p.id)?.junto_com_guia_id);
  const juntos = new Map(caixas.map((p) => [p.id, irmaosNaCaixa(irmaos.get(p.id), p.id).map((i) => i.id_externo)]));
  return { caixas, juntos };
}

export const rotuloMesmaCaixa = (ids: string[]) => (ids.length ? `+ ${ids.join(", ")} na mesma caixa` : "");
