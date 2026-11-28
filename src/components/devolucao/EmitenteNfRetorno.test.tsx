import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EmitenteNfRetorno, motivoEmitenteValido } from "./EmitenteNfRetorno";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), erro: vi.fn(), sucesso: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("sonner", () => ({ toast: { error: mocks.erro, success: mocks.sucesso } }));
const infoBase = { emitente: "cliente", sugerido: "cliente", porque: "Cliente contribuinte", manual: false, motivo: null, em: null, por_nome: null, pode_trocar: true };

describe("emitente da NF de retorno", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mocks.rpc.mockResolvedValue({ data: infoBase, error: null });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("troca diferente da sugestão exige pelo menos cinco caracteres sem espaços nas pontas", () => {
    expect(motivoEmitenteValido("fetely", "cliente", " abcd ")).toBe(false);
    expect(motivoEmitenteValido("fetely", "cliente", " abcde ")).toBe(true);
  });
  it("voltar ao sugerido não exige motivo", () => {
    expect(motivoEmitenteValido("cliente", "cliente", "")).toBe(true);
    expect(motivoEmitenteValido("fetely", "fetely", "")).toBe(true);
  });

  function abrir() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onMudou = vi.fn();
    render(<QueryClientProvider client={qc}><EmitenteNfRetorno devolucaoId="dev-1" onMudou={onMudou} /></QueryClientProvider>);
    return { qc, onMudou };
  }

  it("não oferece troca quando o banco não permite", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...infoBase, pode_trocar: false }, error: null });
    abrir();
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("fn_devolucao_nf_emitente_info", { p_devolucao_id: "dev-1" }));
    await screen.findByText("Cliente", { selector: "strong" });
    expect(screen.queryByRole("button", { name: "Trocar" })).toBeNull();
  });

  it("salva a troca, atualiza as queries e lê o novo emitente", async () => {
    let info = infoBase;
    mocks.rpc.mockImplementation(async (nome, args) => {
      if (nome === "fn_devolucao_definir_emitente") {
        info = { ...info, emitente: args.p_emitente, manual: true };
        return { data: { ok: true }, error: null };
      }
      return { data: info, error: null };
    });
    const { qc, onMudou } = abrir();
    const invalidar = vi.spyOn(qc, "invalidateQueries");
    fireEvent.click(await screen.findByRole("button", { name: "Trocar" }));
    expect(screen.getByRole("radio", { name: "Cliente" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Fetely" }));
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo (obrigatório)"), { target: { value: "Cliente pediu emissão" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(onMudou).toHaveBeenCalledTimes(1));
    expect(mocks.rpc).toHaveBeenCalledWith("fn_devolucao_definir_emitente", { p_devolucao_id: "dev-1", p_emitente: "fetely", p_motivo: "Cliente pediu emissão" });
    for (const queryKey of [["devolucao", "nf-emitente", "dev-1"], ["pode-gerar-nf", "dev-1"], ["vw_devolucao_funil"]]) {
      expect(invalidar).toHaveBeenCalledWith({ queryKey });
    }
    await screen.findByText("Fetely", { selector: "strong" });
  });

  it("mostra a mensagem real do banco e mantém o diálogo quando recusa", async () => {
    mocks.rpc.mockImplementation(async (nome) => nome === "fn_devolucao_definir_emitente"
      ? { data: { ok: false, erro: "Não dá mais para trocar: a NF de retorno já existe ou o caso está fechado." }, error: null }
      : { data: infoBase, error: null });
    const { onMudou } = abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Trocar" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.erro).toHaveBeenCalledWith("Não dá mais para trocar: a NF de retorno já existe ou o caso está fechado."));
    expect(onMudou).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});