import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({ produtos: vi.fn(), galeria: vi.fn(), manuais: vi.fn() }));
const q = (data: unknown) => ({ data, isLoading: false, error: null });
vi.mock("@/hooks/useMidiaGestao", () => ({
  KEY_MIDIA: ["midia-gestao"],
  useMidiaResumo: () => q(null), useMidiaProdutos: mocks.produtos, useMidiaGaleria: mocks.galeria,
  useVariantesSemVinculo: () => q([]), useContagemSemVinculo: () => q(0),
}));
vi.mock("@/hooks/useFotosProduto", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useFotosProduto")>(),
  useFotosDoProduto: mocks.manuais,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/components/layout/PageHeader", () => ({ PageHeader: ({ acoes }: { acoes?: React.ReactNode }) => <div>{acoes}</div> }));
vi.mock("@/components/layout/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/tabela/RodapePaginacao", () => ({ RodapePaginacao: () => null, DEFAULT_PAGE_SIZE: 50 }));
vi.mock("@/components/produto/ProdutoAbas", () => ({ ProdutoAbas: () => null }));

import FotosProduto from "@/pages/acervo/FotosProduto";

describe("aba Fotos", () => {
  beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    mocks.produtos.mockReturnValue(q([]));
    mocks.galeria.mockReturnValue(q([]));
    mocks.manuais.mockReturnValue(q([]));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it("renderiza uma tabela só na página", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/vendas/produto/fotos"]}><FotosProduto /></MemoryRouter></QueryClientProvider>,
    );
    expect(container.querySelectorAll("table")).toHaveLength(1);
  });

  it.each([true, false])("prioridade da principal com foto manual principal=%s", (principalManual) => {
    const manualUrl = "https://example.test/manual.jpg";
    const shopifyUrl = "https://example.test/shopify.jpg";
    mocks.produtos.mockReturnValue(q([{
      cod_cadastro: "01234", nome_comercial: "Produto", ativo: true,
      situacao: "com_foto", foto_principal_url: principalManual ? manualUrl : shopifyUrl,
    }]));
    mocks.galeria.mockReturnValue(q([{
      id: "shopify", tipo: "foto", principal: true, url_800: shopifyUrl,
    }]));
    mocks.manuais.mockReturnValue(q([{
      id: "manual", cod_cadastro: "01234", principal: principalManual, url: manualUrl,
    }]));
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/vendas/produto/fotos?detalhe=01234"]}><FotosProduto /></MemoryRouter></QueryClientProvider>,
    );
    const principal = screen.getByText("principal", { exact: true });
    expect(principal.closest("div.relative")?.querySelector("img")?.getAttribute("src"))
      .toBe(principalManual ? manualUrl : shopifyUrl);
    expect(screen.queryByText("principal na Shopify", { exact: true }) !== null).toBe(principalManual);
    expect(container.querySelector("table img")?.getAttribute("src"))
      .toBe(principalManual ? manualUrl : shopifyUrl);
  });
});
