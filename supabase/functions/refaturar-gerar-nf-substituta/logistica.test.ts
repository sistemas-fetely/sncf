import { describe, expect, it, vi } from "vitest";
import { SEM_SERVICO, transporteIntegrado, volumeNovo } from "./logistica";
import { BlingHttpError } from "../_shared/bling/bling-client";

const base = { fretePorConta: 0, frete: 32.85, etiqueta: { endereco: "Rua Coemaçu", numero: "1009" } };
const servico = { id: 17, codigo: "03298", aliases: ["PAC CONTRATO AG"], ativo: true, transportador: { id: 90 } };
const mae = { transporte: { transportador: { nome: "BENINCA", numeroDocumento: "123" }, volumes: [{ id: 16256204230, codigoRastreamento: "AP595844710BR" }] } };
function leitura() {
  return vi.fn(async (path: string): Promise<unknown> => {
    if (path === "/nfe/27088558420") return { data: mae };
    if (path === "/logisticas/objetos/16256204230") return { data: { servico: { id: 17 }, rastreamento: { codigo: "AP595844710BR" } } };
    if (path === "/logisticas/servicos/17") return { data: servico };
    if (path.startsWith("/logisticas/servicos?")) return { data: [servico] };
    throw new Error(`GET inesperado ${path}`);
  });
}
const contexto = () => ({ nfOriginalId: 27088558420, trocaCd: false, fretePedido: vi.fn().mockResolvedValue({ alias: "PAC CONTRATO AG", transportadorId: 90 }) });

describe("logística integrada da NF substituta (refaturar e reenvio)", () => {
  it("herda serviço do volume da 000745, não o ID nem rastreio antigo", async () => {
    const get = leitura(); const c = contexto();
    const r = await transporteIntegrado(base, c, get);
    expect(r.volumes).toEqual([{ servico: "PAC CONTRATO AG" }]);
    expect(r.transportador).toEqual({ nome: "BENINCA", numeroDocumento: "123", id: 90 });
    expect(JSON.stringify(r)).not.toContain("AP595844710BR");
    expect(JSON.stringify(r)).not.toContain("16256204230");
    expect(r.etiqueta).toEqual(base.etiqueta);
    expect(r.frete).toBe(32.85);
    expect(c.fretePedido).not.toHaveBeenCalled();
    expect(get.mock.calls.map(([p]) => p)).toEqual(["/nfe/27088558420", "/logisticas/objetos/16256204230", "/logisticas/servicos/17"]);
  });
  it("mãe sem volumes e sem troca de CD espelha a mãe, sem logística integrada", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: { transporte: { volumes: [], transportador: {} } } } : { data: [servico] });
    const c = { ...contexto(), origem: vi.fn() };
    const r = await transporteIntegrado({ ...base, volumes: [{ id: 1 }], transportador: { id: 2 } }, c, get);
    expect(r).not.toHaveProperty("volumes"); expect(r).not.toHaveProperty("transportador");
    expect(r.frete).toBe(32.85); expect(r.etiqueta).toEqual(base.etiqueta); expect(r.fretePorConta).toBe(0);
    expect(c.fretePedido).not.toHaveBeenCalled(); expect(c.origem).toHaveBeenCalledWith("mae_sem_logistica");
    expect(get.mock.calls.map(([p]) => p)).toEqual(["/nfe/27088558420"]);
  });
  it("mãe sem volumes COM troca de CD continua exigindo serviço do pedido", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: { transporte: { volumes: [] } } } : { data: [] });
    const c = { ...contexto(), trocaCd: true };
    await expect(transporteIntegrado(base, c, get)).rejects.toThrow(SEM_SERVICO);
    expect(c.fretePedido).toHaveBeenCalledOnce();
  });
  it("sem volumes na mãe com troca de CD usa modal/transportadora do pedido", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: { transporte: { volumes: [] } } } : p.startsWith("/contatos/") ? { data: { nome: "Agência SNCF", numeroDocumento: "123" } } : { data: [servico] });
    const c = { ...contexto(), trocaCd: true }; const r = await transporteIntegrado(base, c, get);
    expect(r.volumes).toEqual([{ servico: "PAC CONTRATO AG" }]);
    expect(c.fretePedido).toHaveBeenCalledOnce();
  });
  it("volume sem serviço também usa a configuração do pedido", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: { transporte: { volumes: [{}] } } } : p.startsWith("/contatos/") ? { data: { nome: "Agência SNCF", numeroDocumento: "123" } } : { data: [servico] });
    const c = contexto(); expect((await transporteIntegrado(base, c, get)).volumes).toEqual([{ servico: "PAC CONTRATO AG" }]);
    expect(c.fretePedido).toHaveBeenCalledOnce();
  });
  it("troca de CD escolhe serviço da agência nova, nunca o serviço da mãe", async () => {
    const sp = { ...servico, id: 18, transportador: { id: 91 }, aliases: ["PAC SP"] };
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: mae } : p.startsWith("/contatos/") ? { data: { nome: "Agência SP", numeroDocumento: "456" } } : { data: [servico, sp] });
    const c = { ...contexto(), trocaCd: true, fretePedido: vi.fn().mockResolvedValue({ alias: "PAC SP", transportadorId: 91 }) };
    const r = await transporteIntegrado(base, c, get);
    expect(r.volumes).toEqual([{ servico: "PAC SP" }]); expect(r.transportador).toEqual({ id: 91, nome: "Agência SP", numeroDocumento: "456" });
    expect(get.mock.calls.map(([p]) => p)).not.toContain("/logisticas/objetos/16256204230");
  });
  it("não aceita serviço com alias certo mas transportadora de outro CD", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: mae } : { data: [servico] });
    await expect(transporteIntegrado(base, { ...contexto(), trocaCd: true, fretePedido: async () => ({ alias: "PAC CONTRATO AG", transportadorId: 91 }) }, get)).rejects.toThrow(SEM_SERVICO);
  });
  it("sem mãe e sem serviço do pedido falha com a mensagem pedida", async () => {
    const get = vi.fn().mockResolvedValue({ data: { transporte: { volumes: [] } } });
    await expect(transporteIntegrado(base, { ...contexto(), trocaCd: true, fretePedido: async () => ({ alias: "", transportadorId: 90 }) }, get)).rejects.toThrow(SEM_SERVICO);
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("recusa serviço duplicado em vez de escolher arbitrariamente", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: mae } : { data: [servico, { ...servico, id: 18 }] });
    await expect(transporteIntegrado(base, { ...contexto(), trocaCd: true }, get)).rejects.toThrow("2 serviços compatíveis");
  });
  it("serviço inativo não pode gerar etiqueta", () => {
    expect(() => volumeNovo({ ...servico, ativo: false })).toThrow(SEM_SERVICO);
  });
  it("mantém um volume por volume da mãe sem referências antigas", async () => {
    const get = leitura(); get.mockImplementation(async (p) => p.startsWith("/nfe/") ? { data: { transporte: { ...mae.transporte, volumes: [mae.transporte.volumes[0], mae.transporte.volumes[0]] } } } : p.includes("/objetos/") ? { data: { servico: { id: 17 } } } : { data: servico });
    expect((await transporteIntegrado(base, contexto(), get)).volumes).toEqual([{ servico: "PAC CONTRATO AG" }, { servico: "PAC CONTRATO AG" }]);
  });
  it("falha de GET da mãe não é disfarçada como ausência de serviço", async () => {
    const get = vi.fn().mockRejectedValue(new Error("Bling 403 sem escopo"));
    await expect(transporteIntegrado(base, contexto(), get)).rejects.toThrow("Bling 403 sem escopo");
  });
  it("informa que a prévia real herdou da mãe, sem acionar fallback", async () => {
    const origem = vi.fn();
    await transporteIntegrado(base, { ...contexto(), origem }, leitura());
    expect(origem).toHaveBeenCalledWith("nf_mae");
  });
  it("objeto antigo ausente (404) usa serviço do pedido, sem disfarçar outros erros", async () => {
    const get = leitura();
    get.mockImplementation(async (p) => {
      if (p.startsWith("/nfe/")) return { data: mae };
      if (p.includes("/objetos/")) throw new BlingHttpError("Objeto ausente", 404);
      if (p.startsWith("/contatos/")) return { data: { nome: "Agência SNCF", numeroDocumento: "123" } };
      return { data: [servico] };
    });
    const c = contexto();
    expect((await transporteIntegrado(base, c, get)).volumes).toEqual([{ servico: "PAC CONTRATO AG" }]);
    expect(c.fretePedido).toHaveBeenCalledOnce();
  });
});