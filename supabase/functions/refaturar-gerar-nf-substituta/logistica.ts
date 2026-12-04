// NFe POST exige volumes[].servico (alias); o id do volume GET é readOnly.
// Resolver o serviço pelo objeto antigo, nunca reutilizar seu id ou rastreamento.
import { BlingHttpError } from "../_shared/bling/bling-client.ts";
export const SEM_SERVICO = "NF substituta sem serviço de frete integrado — informe o serviço";
type Objeto = Record<string, unknown>;
export const objeto = (v: unknown): Objeto => v && typeof v === "object" && !Array.isArray(v) ? v as Objeto : {};
const texto = (v: unknown) => typeof v === "string" ? v.trim() : "";
const id = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
export type GetBling = (path: string) => Promise<unknown>;
export type FretePedido = { alias: string; transportadorId: number };
export type OrigemLogistica = "nf_mae" | "pedido_cd" | "mae_sem_logistica";
export type ContextoLogistica = { nfOriginalId: number; trocaCd: boolean; fretePedido: () => Promise<FretePedido>; origem?: (fonte: OrigemLogistica) => void };

function aliasServico(s: Objeto): string {
  const aliases = Array.isArray(s.aliases) ? s.aliases.map(texto).filter(Boolean) : [];
  return aliases[0] || texto(s.codigo);
}

export function exigirLogistica(transporte: Objeto): void {
  if (!Array.isArray(transporte.volumes) || !transporte.volumes.length || transporte.volumes.some((v) => !texto(objeto(v).servico))) throw new Error(SEM_SERVICO);
}

export function volumeNovo(servico: unknown): { servico: string } {
  const s = objeto(servico);
  // O código é o identificador do serviço quando não há alias cadastrado.
  const alias = aliasServico(s);
  if (!alias || s.ativo === false) throw new Error(SEM_SERVICO);
  return { servico: alias };
}

async function servicoDaMae(volume: unknown, get: GetBling): Promise<Objeto | null> {
  try {
    const v = objeto(volume);
    const direto = objeto(v.servico);
    let servicoId = id(direto.id);
    if (!servicoId && id(v.id)) {
      const r = objeto(await get(`/logisticas/objetos/${id(v.id)}`));
      servicoId = id(objeto(objeto(r.data).servico).id);
    }
    if (servicoId) return objeto(objeto(await get(`/logisticas/servicos/${servicoId}`)).data);
    if (texto(v.servico)) return { aliases: [texto(v.servico)], transportador: {} };
    return null;
  } catch (e) {
    // Objeto/serviço ausente na mãe permite o fallback; falhas da API não são ausência.
    if (e instanceof BlingHttpError && e.status === 404) return null;
    throw e;
  }
}

async function servicoDoPedido(frete: FretePedido, get: GetBling): Promise<Objeto> {
  if (!texto(frete.alias) || !id(frete.transportadorId)) throw new Error(SEM_SERVICO);
  const encontrados: Objeto[] = [];
  for (let pagina = 1; pagina <= 50; pagina++) {
    const r = objeto(await get(`/logisticas/servicos?pagina=${pagina}&limite=100`));
    if (!Array.isArray(r.data)) throw new Error("Bling retornou lista de serviços inválida.");
    for (const linha of r.data) {
      const s = objeto(linha);
      const nomes = [texto(s.codigo), texto(s.descricao), ...(Array.isArray(s.aliases) ? s.aliases.map(texto) : [])];
      if (s.ativo !== false && nomes.includes(frete.alias) && id(objeto(s.transportador).id) === frete.transportadorId) encontrados.push(s);
    }
    if (r.data.length < 100) {
      if (encontrados.length !== 1) throw new Error(`${SEM_SERVICO} (${encontrados.length} serviços compatíveis com o CD).`);
      return encontrados[0];
    }
  }
  throw new Error(`${SEM_SERVICO} (consulta de serviços incompleta).`);
}

export async function transporteIntegrado(base: Objeto, contexto: ContextoLogistica, get: GetBling) {
  if (!id(contexto.nfOriginalId)) throw new Error("NF original sem ID Bling.");
  const resposta = objeto(await get(`/nfe/${contexto.nfOriginalId}`));
  if (!resposta.data || typeof resposta.data !== "object") throw new Error("Bling não retornou a NF original.");
  const transporteMae = objeto(objeto(resposta.data).transporte);
  const volumesMae = Array.isArray(transporteMae.volumes) ? transporteMae.volumes : [];
  if (!contexto.trocaCd && volumesMae.length === 0) {
    // MAE-SEM-LOGISTICA-ESPELHA: mãe sem logística integrada (etiqueta SNCF) → substituta espelha, sem volumes/transportador.
    const { volumes: _v, transportador: _t, contato: _c, codigoRastreamento: _r, ...restante } = base;
    contexto.origem?.("mae_sem_logistica");
    return { ...restante };
  }
  const volumes: Array<{ servico: string }> = [];
  let transportadorId: number | null = null;
  if (!contexto.trocaCd) {
    for (const v of volumesMae) {
      const servico = await servicoDaMae(v, get);
      if (!servico || servico.ativo === false || !aliasServico(servico)) { volumes.length = 0; break; }
      volumes.push(volumeNovo(servico));
      const atual = id(objeto(servico.transportador).id) || id(objeto(transporteMae.transportador).id);
      if (transportadorId && atual && transportadorId !== atual) throw new Error(`${SEM_SERVICO} (transportadores divergentes na NF mãe).`);
      transportadorId = atual || transportadorId;
    }
  }
  const herdado = volumes.length > 0 && transportadorId !== null;
  if (!herdado) {
    const frete = await contexto.fretePedido();
    const servico = await servicoDoPedido(frete, get);
    volumes.splice(0, volumes.length, ...Array.from({ length: Math.max(1, volumesMae.length) }, () => volumeNovo(servico)));
    transportadorId = frete.transportadorId;
  }
  // Whitelist do POST: nenhuma referência a objeto, etiqueta ou rastreio antigo.
  // Etiqueta/endereço/frete da substituta (RPC) continuam intocados.
  const { volumes: _volumes, transportador: _transportador, contato: _contato, codigoRastreamento: _rastreio, ...restante } = base;
  const transportadorMae = objeto(transporteMae.transportador);
  // NFe transporte.transportador exige nome/documento, não apenas o id do contato.
  let cadastro = transportadorMae;
  if (!herdado || !texto(cadastro.nome)) cadastro = objeto(objeto(await get(`/contatos/${transportadorId}`)).data);
  if (!texto(cadastro.nome)) throw new Error(`${SEM_SERVICO} (transportador sem nome no Bling).`);
  const transportador = { id: transportadorId, nome: texto(cadastro.nome), numeroDocumento: texto(cadastro.numeroDocumento) };
  contexto.origem?.(herdado ? "nf_mae" : "pedido_cd");
  return { ...restante, transportador, volumes };
}