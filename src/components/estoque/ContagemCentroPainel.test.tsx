import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hojeISO } from "@/lib/data";
import { ContagemCentroPainel } from "./ContagemCentroPainel";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: mocks }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ roles: [] }) }));
vi.mock("@/hooks/useImagemProduto", () => ({ useImagensPorCod: () => ({ data: new Map() }) }));
vi.mock("@/components/produto/CodProduto", () => ({ CodProduto: ({ chave }: { chave: string }) => <span>{chave}</span> }));
vi.mock("@/components/acesso/BotaoGuardado", () => ({ BotaoGuardado: ({ slug: _slug, rotuloAcao: _rotulo, ...props }: any) => <button {...props} /> }));
vi.mock("@/components/acervo/BlingCardPainel", () => ({ FiltroColecao: () => null }));
vi.mock("./MiniaturaProduto", () => ({ MiniaturaProduto: () => null }));
vi.mock("./ImportarContagemDialog", () => ({ ImportarContagemDialog: () => null }));
vi.mock("./AplicarContagemDialog", () => ({ AplicarContagemDialog: () => null }));
vi.mock("./LeitorCodigoBarras", () => ({ LeitorCodigoBarras: () => null }));

const linha = (sku: string, fiscal_sadio: number, a_caminho: number, fisico: number | null = null) => ({
  sku, cod_cadastro: sku, nome_comercial: `Produto ${sku}`, cor_nome: null, colecao: null,
  fiscal_sadio, a_caminho, contabil: fiscal_sadio + a_caminho, fisico, virtual: fiscal_sadio,
});

function abrir(aba = "pendentes", qtd: Record<string, string> = {}) {
  window.localStorage.setItem(`sncf.inventario.rascunho.SITE-SP.${hojeISO()}`, JSON.stringify({ ordem: Object.keys(qtd), qtd }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter initialEntries={[`/?ct_aba=${aba}`]}><QueryClientProvider client={client}><ContagemCentroPainel /></QueryClientProvider></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mocks.from.mockImplementation((tabela: string) => {
    const dados = tabela === "vw_estoque_cockpit"
      ? [linha("01493", 4, 20), linha("SO-CAMINHO", 0, 20), linha("FISICO-ZERO", 0, 20, 0), linha("SADIO", 2, 0), linha("PRAZO", 4, 20)]
      : tabela === "centro_distribuicao" ? [{ id: "centro", codigo: "SITE-SP", rotulo_curto: "Site SP" }]
      : tabela === "estoque_parametro" ? { valor: "30" }
      : tabela === "contagem_estoque" ? [{ sku: "PRAZO", qtd_contada: 1, data_contagem: hojeISO(), criado_por: null }]
      : [];
    const resposta = { data: dados, error: null };
    const consulta: any = { then: (resolve: any) => Promise.resolve(resposta).then(resolve) };
    for (const metodo of ["select", "eq", "in", "neq", "order", "limit", "range", "single"]) consulta[metodo] = vi.fn(() => consulta);
    return consulta;
  });
  mocks.rpc.mockResolvedValue({ data: { ok: true, itens: 4, divergencias: [] }, error: null });
});
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("Inventário usa o saldo sadio", () => {
  it("01493: sadio 4 + 20 a caminho, contado 1, diferença −3", async () => {
    abrir();
    const input = await screen.findByRole("spinbutton", { name: "Contado 01493" });
    const row = input.closest("tr")!;
    expect(within(row).getAllByRole("cell")[2]).toHaveTextContent("4+20 a caminho");
    fireEvent.change(input, { target: { value: "1" } });
    expect(within(screen.getByRole("spinbutton", { name: "Contado 01493" }).closest("tr")!).getAllByRole("cell")[6]).toHaveTextContent("-3");
  });

  it("resumo considera sobra ao contar 5 sobre sadio 4, mesmo com 20 a caminho", async () => {
    abrir("pendentes", { "01493": "5" });
    await screen.findByRole("spinbutton", { name: "Contado 01493" });
    await waitFor(() => expect(screen.getByText("Sobras").parentElement).toHaveTextContent("Sobras1"));
    expect(screen.getByText("Faltas").parentElement).toHaveTextContent("Faltas0");
  });

  it("pendentes excluem só a caminho, mas preservam físico zero e saldo sadio", async () => {
    abrir();
    await screen.findByRole("spinbutton", { name: "Contado 01493" });
    expect(screen.queryByRole("spinbutton", { name: "Contado SO-CAMINHO" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Contado FISICO-ZERO" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Contado SADIO" })).toBeInTheDocument();
  });

  it("no prazo usa sadio atual quando não há saldo histórico", async () => {
    abrir("prazo");
    const tab = await screen.findByRole("tab", { name: "Contados no prazo (1)" });
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
    const cell = await screen.findByText("PRAZO", { selector: "span" });
    const cells = within(cell.closest("tr")!).getAllByRole("cell");
    expect(cells[4]).toHaveTextContent("4atual");
    expect(cells[5]).toHaveTextContent("-3");
  });

  it("total zera a mesma lista elegível, inclusive itens no prazo, nunca só a caminho", async () => {
    abrir("pendentes", { "01493": "1" });
    await screen.findByRole("spinbutton", { name: "Contado SADIO" });
    fireEvent.click(screen.getByRole("button", { name: "Registrar contagem (1)" }));
    fireEvent.click(screen.getByRole("button", { name: /Contagem total/ }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("fn_registrar_contagem", {
      p_centro_codigo: "SITE-SP", p_data: hojeISO(), p_itens: [
        { sku: "01493", qtd: 1, condicao: "sadio" },
        { sku: "FISICO-ZERO", qtd: 0, condicao: "sadio" },
        { sku: "SADIO", qtd: 0, condicao: "sadio" },
        { sku: "PRAZO", qtd: 0, condicao: "sadio" },
      ],
    }));
  });
});