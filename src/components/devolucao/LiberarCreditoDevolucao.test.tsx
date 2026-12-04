import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LiberarCreditoDevolucao } from "./LiberarCreditoDevolucao";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("./ReenvioDevolucao", () => ({ useEhAdminDevolucao: () => ({ data: true }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

const devolucao = { id: "dev-1", canal: "site_sp", desfecho: "haver", haver_id: null, status: "aguardando_retorno" };

describe("liberar crédito antes da conferência", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it("chama a RPC, mostra o valor e espera o funil atualizar antes de fechar", async () => {
    let concluirAtualizacao: () => void = () => {};
    const atualizando = new Promise<void>((resolve) => { concluirAtualizacao = resolve; });
    const onLiberado = vi.fn(() => atualizando);
    mocks.rpc.mockResolvedValue({ data: { ok: true, valor: 123.45 }, error: null });
    render(<LiberarCreditoDevolucao devolucao={devolucao} onLiberado={onLiberado} />);
    fireEvent.click(screen.getByRole("button", { name: "Liberar crédito agora" }));
    expect(screen.getByText("O crédito fica disponível para o cliente agora, antes de o produto voltar. A devolução continua aberta até a conferência.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Motivo (mínimo 5 caracteres)"), { target: { value: "  Cliente precisa trocar  " } });
    fireEvent.click(screen.getByRole("button", { name: "Liberar crédito" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("devolucao_liberar_credito", { p_devolucao_id: "dev-1", p_motivo: "Cliente precisa trocar" }));
    expect(onLiberado).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    concluirAtualizacao();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mocks.success).toHaveBeenCalledWith("Crédito de R$ 123,45 liberado para o cliente");
  });

  it("mostra o erro do banco sem fechar nem atualizar o funil", async () => {
    const onLiberado = vi.fn();
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Só administrador pode liberar o crédito antes da conferência." } });
    render(<LiberarCreditoDevolucao devolucao={devolucao} onLiberado={onLiberado} />);
    fireEvent.click(screen.getByRole("button", { name: "Liberar crédito agora" }));
    fireEvent.change(screen.getByLabelText("Motivo (mínimo 5 caracteres)"), { target: { value: "Motivo válido" } });
    fireEvent.click(screen.getByRole("button", { name: "Liberar crédito" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Só administrador pode liberar o crédito antes da conferência."));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onLiberado).not.toHaveBeenCalled();
  });
});
