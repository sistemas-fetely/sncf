import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CancelarDevolucao, podeConfirmarDesistencia } from "./CancelarDevolucao";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), erro: vi.fn(), sucesso: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/hooks/usePermissaoAcao", () => ({ usePermissaoAcaoOuSuperAdmin: () => ({ permitido: true, carregando: false }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.erro, success: mocks.sucesso } }));

describe("desistência da devolução", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: { pode: true, motivo: null }, error: null }); });
  afterEach(cleanup);

  it("exige motivo de cinco caracteres sem espaços nas pontas", () => {
    expect(podeConfirmarDesistencia({ pode: true, motivo: null }, " abcd ")).toBe(false);
    expect(podeConfirmarDesistencia({ pode: true, motivo: null }, " abcde ")).toBe(true);
  });
  it("bloqueio do banco, carregamento e envio nunca permitem confirmar", () => {
    expect(podeConfirmarDesistencia(undefined, "Cliente desistiu")).toBe(false);
    expect(podeConfirmarDesistencia({ pode: false, motivo: "NF já emitida" }, "Cliente desistiu")).toBe(false);
    expect(podeConfirmarDesistencia({ pode: true, motivo: null }, "Cliente desistiu", true)).toBe(false);
  });

  function abrir() {
    const onCancelou = vi.fn().mockResolvedValue(undefined);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Gaveta() {
      const [aberta, setAberta] = useState(true);
      return aberta ? <CancelarDevolucao devolucaoId="dev-1" numero="DEV-123" onCancelou={async () => { await onCancelou(); setAberta(false); }} /> : null;
    }
    render(<QueryClientProvider client={qc}><TooltipProvider><Gaveta /></TooltipProvider></QueryClientProvider>);
    return { onCancelou };
  }

  it("pode=false desabilita a ação e não chama cancelamento", async () => {
    mocks.rpc.mockResolvedValue({ data: { pode: false, motivo: "A mercadoria já voltou ao CD." }, error: null });
    abrir();
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("fn_devolucao_desistir_info", { p_devolucao_id: "dev-1" }));
    expect(screen.getByRole("button", { name: "Cancelar devolução" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar devolução" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("confirma pelo motivo e aguarda atualização antes de fechar a gaveta", async () => {
    mocks.rpc.mockImplementation(async (nome) => nome === "fn_devolucao_desistir"
      ? { data: { ok: true }, error: null } : { data: { pode: true, motivo: null }, error: null });
    const { onCancelou } = abrir();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar devolução" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Cancelar devolução" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Motivo"), { target: { value: "abcd" } });
    expect(dialog.getByRole("button", { name: "Cancelar devolução" })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Motivo"), { target: { value: " Cliente desistiu " } });
    fireEvent.click(dialog.getByRole("button", { name: "Cancelar devolução" }));
    await waitFor(() => expect(onCancelou).toHaveBeenCalledTimes(1));
    expect(mocks.rpc).toHaveBeenCalledWith("fn_devolucao_desistir", { p_devolucao_id: "dev-1", p_motivo: "Cliente desistiu" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancelar devolução" })).toBeNull());
    expect(mocks.sucesso).toHaveBeenCalledTimes(1);
  });

  it.each([
    { data: { ok: false, erro: "A NF de venda foi para cancelamento." }, error: null },
    { data: null, error: { message: "A NF de venda foi para cancelamento." } },
  ])("erro real é mostrado e mantém a gaveta aberta", async (resposta) => {
    mocks.rpc.mockImplementation(async (nome) => nome === "fn_devolucao_desistir"
      ? resposta : { data: { pode: true, motivo: null }, error: null });
    const { onCancelou } = abrir();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar devolução" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Cancelar devolução" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Motivo"), { target: { value: "Cliente desistiu" } });
    fireEvent.click(dialog.getByRole("button", { name: "Cancelar devolução" }));
    await waitFor(() => expect(mocks.erro).toHaveBeenCalledWith("A NF de venda foi para cancelamento."));
    expect(onCancelou).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mocks.sucesso).not.toHaveBeenCalled();
  });
});