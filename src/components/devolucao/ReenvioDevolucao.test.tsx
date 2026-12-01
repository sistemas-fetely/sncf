import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReenvioPainel, type ReenvioLinha } from "./ReenvioDevolucao";

const mocks = vi.hoisted(() => ({ cep: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/viacep", () => ({ fetchCep: mocks.cep }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
const resultado = { cep: "01001-000", logradouro: "Praça da Sé", bairro: "Sé", localidade: "São Paulo", uf: "SP", complemento: "Não usar" };
function abrir() {
  const r: ReenvioLinha = { id: "dev-1", numero: "DEV-1", pedido_ref: null, endereco_reenvio: null, nf_sub_status: null, nf_sub_numero: null, nf_sub_erro: null, reenvio_status: null, reenvio_erro: null, reenvio_forcado_em: null, reenvio_xpm_anterior: null, xpm_expedicao_codigo: null, qtd_declarada: 1, qtd_retornada: 1, etapa: null, etapa_rotulo: null, etapa_descricao: null, etapa_tom: null };
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReenvioPainel r={r} onMudou={vi.fn()} /></QueryClientProvider>);
}
describe("CEP no endereço do reenvio", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: false, error: null }); });
  afterEach(cleanup);
  it("busca com oito dígitos, preenche o endereço e preserva número/complemento manuais", async () => {
    mocks.cep.mockResolvedValue(resultado); abrir();
    fireEvent.change(screen.getByLabelText("Número"), { target: { value: "42" } });
    fireEvent.change(screen.getByLabelText("Complemento"), { target: { value: "Casa" } });
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "0100100" } });
    expect(mocks.cep).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01001000" } });
    await waitFor(() => expect(screen.getByLabelText("Logradouro")).toHaveValue("Praça da Sé"));
    expect(mocks.cep).toHaveBeenCalledWith("01001000");
    expect(screen.getByLabelText("CEP")).toHaveValue("01001-000");
    expect(screen.getByLabelText("Bairro")).toHaveValue("Sé");
    expect(screen.getByLabelText("Cidade")).toHaveValue("São Paulo");
    expect(screen.getByLabelText("UF")).toHaveValue("SP");
    expect(screen.getByLabelText("Número")).toHaveValue("42");
    expect(screen.getByLabelText("Complemento")).toHaveValue("Casa");
    expect(screen.getByLabelText("Número")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Logradouro"), { target: { value: "Rua manual" } });
    expect(screen.getByLabelText("Logradouro")).toHaveValue("Rua manual");
  });
  it("repete ao sair após falha e mantém todos os campos disponíveis", async () => {
    mocks.cep.mockResolvedValue(null); abrir();
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01001000" } });
    await waitFor(() => expect(mocks.cep).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.blur(screen.getByLabelText("CEP"));
    await waitFor(() => expect(mocks.cep).toHaveBeenCalledTimes(2));
    for (const nome of ["Logradouro", "Número", "Complemento", "Bairro", "Cidade", "UF"]) expect(screen.getByLabelText(nome)).toBeEnabled();
  });
  it("CEP geral permite preencher rua à mão", async () => {
    mocks.cep.mockResolvedValue({ ...resultado, logradouro: "", bairro: "" }); abrir();
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01001000" } });
    await waitFor(() => expect(screen.getByLabelText("Cidade")).toHaveValue("São Paulo"));
    expect(screen.getByLabelText("Logradouro")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Logradouro"), { target: { value: "Rua local" } });
    expect(screen.getByLabelText("Logradouro")).toHaveValue("Rua local");
  });
  it("ignora resultado antigo quando o operador muda o CEP durante a busca", async () => {
    let resolver: (r: typeof resultado) => void = () => {};
    mocks.cep.mockReturnValue(new Promise(resolve => { resolver = resolve; })); abrir();
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01001000" } });
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "123" } });
    await act(async () => resolver(resultado));
    expect(screen.getByLabelText("Cidade")).toHaveValue("");
    expect(screen.getByLabelText("CEP")).toHaveValue("123");
  });
});