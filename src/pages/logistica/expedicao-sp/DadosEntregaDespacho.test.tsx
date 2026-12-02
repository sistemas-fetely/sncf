import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { DadosImpressao } from "./tipos";
import { telefoneEntrega, formatarCepEntrega, dadosEntregaDespacho } from "./dadosEntregaDespacho";

const mocks = vi.hoisted(() => ({
  dados: vi.fn(), danfe: vi.fn(), imprimir: vi.fn(), copiar: vi.fn(),
  success: vi.fn(), error: vi.fn(), warning: vi.fn(),
}));
vi.mock("./useMesaSp", () => ({ useDadosImpressao: mocks.dados, useDanfeEtiqueta: mocks.danfe }));
vi.mock("./impressaoMesa", () => ({ imprimirEtiquetaEntrega: mocks.imprimir }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, warning: mocks.warning } }));
import { DadosEntregaDespacho } from "./DadosEntregaDespacho";

const dados: DadosImpressao = {
  pedido: "SHP-1671", canal: "B2C", nf: "123", modal: "Frete Fetely", servico_correios: "PAC", servico_cliente: null,
  frete_cliente_valor: null, frete_gratis: false, volumes: 2, peso_kg: 3.5, itens: [],
  destinatario: { nome: "Cliente", logradouro: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "São Paulo", uf: "SP", cep: "01310100", telefone: "+55 11 99999-1234", documento: null },
  remetente: { nome: null, logradouro: null, numero: null, complemento: null, bairro: null, cidade: null, uf: null, cep: null, telefone: null, completo: false },
};
function abrir(bloqueado = false) {
  return render(<TooltipProvider><DadosEntregaDespacho pedidoId="pedido-real" bloqueado={bloqueado} /></TooltipProvider>);
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.dados.mockReturnValue({ data: dados, isLoading: false, isError: false, error: null });
  mocks.danfe.mockReturnValue({ data: undefined, isFetching: false });
  mocks.imprimir.mockReturnValue(true);
  mocks.copiar.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: mocks.copiar } });
});
afterEach(cleanup);

describe("dados de entrega do despacho", () => {
  it("formata o CEP de oito dígitos", () => {
    expect(formatarCepEntrega("01310100")).toBe("01310-100");
  });
  it("normaliza telefone nacional sem duplicar o país nos links", () => {
    expect(telefoneEntrega("+55 11 99999-1234")).toEqual({ formatado: "(11) 99999-1234", tel: "tel:+5511999991234", whatsapp: "https://wa.me/5511999991234" });
    expect(telefoneEntrega("1133334444").formatado).toBe("(11) 3333-4444");
  });
  it.each(["logradouro", "numero", "telefone"] as const)("identifica ausência de %s sem mudar dados do pedido", (campo) => {
    const incompletos = { ...dados, destinatario: { ...dados.destinatario, [campo]: null } };
    expect(dadosEntregaDespacho(incompletos).incompleto).toBe(true);
    expect(dadosEntregaDespacho(dados).incompleto).toBe(false);
  });
  it("não inventa contatos ausentes", () => {
    expect(telefoneEntrega(null)).toEqual({ formatado: "—", tel: null, whatsapp: null });
    expect(formatarCepEntrega(null)).toBe("—");
  });
  it("copia apenas o telefone formatado e usa somente a leitura de impressão", async () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Copiar Telefone" }));
    await waitFor(() => expect(mocks.copiar).toHaveBeenCalledWith("(11) 99999-1234"));
    expect(mocks.dados).toHaveBeenCalledWith("pedido-real");
  });
  it("propaga falha da área de transferência sem sucesso falso", async () => {
    const erro = new Error("Permissão de cópia negada");
    mocks.copiar.mockRejectedValue(erro);
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Copiar CEP" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(erro.message));
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("reimprime a lista de volumes sem serviço Correios ou gravação de documentos", () => {
    const danfe = { chave_acesso: "chave" };
    mocks.danfe.mockReturnValue({ data: danfe, isFetching: false });
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Reimprimir etiqueta/ }));
    expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith({ ...dados, servico_correios: null }, danfe);
    expect(mocks.danfe).toHaveBeenCalledWith("pedido-real", true);
    expect(dados.servico_correios).toBe("PAC");
    expect(mocks.warning).not.toHaveBeenCalled();
  });
  it("continua imprimindo sem DANFE com aviso", () => {
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Reimprimir etiqueta/ }));
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.imprimir).toHaveBeenCalledExactlyOnceWith({ ...dados, servico_correios: null }, undefined);
  });
  it("não imprime quando bloqueado", () => {
    abrir(true);
    fireEvent.click(screen.getByRole("button", { name: /Reimprimir etiqueta/ }));
    expect(mocks.imprimir).not.toHaveBeenCalled();
  });
  it("não imprime dados antigos quando a leitura falha", () => {
    mocks.dados.mockReturnValue({ data: dados, isError: true, error: new Error("Leitura recusada") });
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Reimprimir etiqueta/ }));
    expect(mocks.imprimir).not.toHaveBeenCalled();
  });
  it("avisa quando a janela é bloqueada", () => {
    mocks.imprimir.mockReturnValue(false);
    abrir();
    fireEvent.click(screen.getByRole("button", { name: /Reimprimir etiqueta/ }));
    expect(mocks.error).toHaveBeenCalledOnce();
  });
});