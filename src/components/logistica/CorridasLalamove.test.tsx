import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EscolherPedidos } from "./CorridasLalamove";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: mocks }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function abrir(finalidade: "entrega" | "troca") {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "ilike", "is", "order"]) chain[method] = () => chain;
  chain.limit = async () => ({ data: [
    { id: "p1", id_externo: "VD-0001", valor_liquido: 100 },
    { id: "p2", id_externo: "VD-0002", valor_liquido: 100 },
  ], error: null });
  mocks.from.mockReturnValue(chain);
  mocks.rpc.mockImplementation(async (_fn, args) => ({ data: {
    finalidade: args.p_pedido_id === "p1" ? finalidade : "entrega",
    motivo: "Motivo do banco",
  }, error: null }));
  const confirmar = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><EscolherPedidos corrida={{
    id: "c1", codigo_externo: "123", status: "concluida", criada_em: "2026-12-10",
    veiculo: null, distancia_km: null, valor_total: 20, destino_endereco: null,
    destino_cep: null, classificacao: "a_classificar", vinculos: [],
  }} onClose={() => {}} onConfirmar={confirmar} /></QueryClientProvider>);
  fireEvent.change(screen.getByPlaceholderText("Buscar pedido (ex.: VD-0196)"), { target: { value: "VD" } });
  return confirmar;
}

async function selecionarPrimeiro() {
  fireEvent.click(await screen.findByRole("button", { name: /VD-0001.*R\$/ }));
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("fn_corrida_finalidade_sugerida", {
    p_pedido_id: "p1", p_corrida_id: "c1",
  }));
  await screen.findByText("Motivo do banco");
}

describe("finalidade manual da corrida", () => {
  it.each(["entrega", "troca"] as const)("confirma a sugestão %s do banco sem alteração manual", async (finalidade) => {
    const confirmar = abrir(finalidade);
    await selecionarPrimeiro();
    fireEvent.click(screen.getByRole("button", { name: "Vincular" }));
    expect(confirmar).toHaveBeenCalledWith(["p1"], finalidade);
  });

  it("preserva a troca manual ao acrescentar outro pedido", async () => {
    const confirmar = abrir("entrega");
    await selecionarPrimeiro();
    fireEvent.click(screen.getByRole("button", { name: "Troca/reenvio" }));
    fireEvent.click(screen.getByRole("button", { name: /VD-0002.*R\$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Vincular" }));
    expect(confirmar).toHaveBeenCalledWith(["p1", "p2"], "troca");
  });

  it("busca nova sugestão quando muda o primeiro pedido selecionado", async () => {
    const confirmar = abrir("troca");
    await selecionarPrimeiro();
    fireEvent.click(screen.getByRole("button", { name: /VD-0002.*R\$/ }));
    fireEvent.click(screen.getByRole("button", { name: "VD-0001" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("fn_corrida_finalidade_sugerida", {
      p_pedido_id: "p2", p_corrida_id: "c1",
    }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Entrega" })).toHaveAttribute("aria-pressed", "true"));
    fireEvent.click(screen.getByRole("button", { name: "Vincular" }));
    expect(confirmar).toHaveBeenCalledWith(["p2"], "entrega");
  });
});