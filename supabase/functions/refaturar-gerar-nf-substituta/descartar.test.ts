import { describe, it, expect, vi } from "vitest";
import { descartarRascunho } from "./descartar";

function deps() {
  return { get: vi.fn().mockResolvedValue({ data: { id: 123, tipo: 1, situacao: 1 } }), delete: vi.fn().mockResolvedValue({ data: { idsExcluidos: [123] } }) };
}
describe("descarte seguro de rascunho de reenvio", () => {
  it("exclui somente o ID conferido e só então confirma a limpeza local", async () => {
    const bling = deps(); const ordem: string[] = [];
    bling.delete.mockImplementation(async () => { ordem.push("excluir"); return { data: { idsExcluidos: [123] } }; });
    await descartarRascunho(123, bling, async () => { ordem.push("limpar"); });
    expect(bling.delete).toHaveBeenCalledWith("/nfe?idsNotas[]=123", { retry: false });
    expect(ordem).toEqual(["excluir", "limpar"]);
  });
  it("aceita exclusão oficial com resposta 204", async () => {
    const bling = deps(); bling.delete.mockResolvedValue(null); const limpar = vi.fn();
    await descartarRascunho(123, bling, limpar); expect(limpar).toHaveBeenCalledTimes(1);
  });
  it.each([5, 6, 2])("situação %i não é rascunho: não exclui nem limpa", async situacao => {
    const bling = deps(); bling.get.mockResolvedValue({ data: { id: 123, tipo: 1, situacao } }); const limpar = vi.fn();
    await expect(descartarRascunho(123, bling, limpar)).rejects.toThrow("não transmitido");
    expect(bling.delete).not.toHaveBeenCalled(); expect(limpar).not.toHaveBeenCalled();
  });
  it("protocolo de autorização impede descarte mesmo com situação pendente", async () => {
    const bling = deps(); bling.get.mockResolvedValue({ data: { id: 123, tipo: 1, situacao: 1, protocolo: "autorizado" } });
    await expect(descartarRascunho(123, bling, vi.fn())).rejects.toThrow("não transmitido"); expect(bling.delete).not.toHaveBeenCalled();
  });
  it("Bling recusou: mantém referências locais e mostra mensagem real", async () => {
    const bling = deps(); bling.delete.mockResolvedValue({ data: { idsExcluidos: [], alertas: ["123: Apenas notas pendentes podem ser excluídas."] } }); const limpar = vi.fn();
    await expect(descartarRascunho(123, bling, limpar)).rejects.toThrow("123: Apenas notas pendentes podem ser excluídas."); expect(limpar).not.toHaveBeenCalled();
  });
  it("erro HTTP não limpa referências", async () => {
    const bling = deps(); bling.delete.mockRejectedValue(new Error("Bling 403: sem permissão")); const limpar = vi.fn();
    await expect(descartarRascunho(123, bling, limpar)).rejects.toThrow("Bling 403: sem permissão"); expect(limpar).not.toHaveBeenCalled();
  });
  it("resposta excluiu outro ID: não limpa este rascunho", async () => {
    const bling = deps(); bling.delete.mockResolvedValue({ data: { idsExcluidos: [999] } }); const limpar = vi.fn();
    await expect(descartarRascunho(123, bling, limpar)).rejects.toThrow("não confirmou"); expect(limpar).not.toHaveBeenCalled();
  });
});