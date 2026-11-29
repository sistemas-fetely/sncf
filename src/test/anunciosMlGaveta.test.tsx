import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";

const linhas = [
  { id: 2, titulo: "Vela Lumier 5 ouro", anuncio_loja_id: "MLB222", url_ml: "https://produto.mercadolivre.com.br/MLB-222", situacao: 1, situacao_rotulo: "Ativo", situacao_cor: "success", preco: 24.9, preco_promocional: 19.9, qtd_imagens: 6, visto_em: "2026-11-29T10:00:00Z" },
  { id: 1, titulo: "Vela Lumier 5 antiga", anuncio_loja_id: "MLB111", url_ml: null, situacao: 3, situacao_rotulo: "Pausado", situacao_cor: "warning", preco: 24.9, preco_promocional: null, qtd_imagens: 3, visto_em: "2026-11-29T10:00:00Z" },
];
const q: any = { select: () => q, or: () => q, eq: () => q, order: () => q, then: (r: any) => Promise.resolve({ data: linhas, error: null }).then(r) };
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => q } }));
import { AnunciosMlGaveta } from "@/components/acervo/AnunciosMlGaveta";

describe("AnunciosMlGaveta", () => {
  it("lista cada anúncio do produto com situação e preço promocional", async () => {
    render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
      <AnunciosMlGaveta produto={{ sku: "VN.5", cod_cadastro: "01586", nome: "Vela 5", foto_url: null, foto_origem: null }} onFechar={() => {}} />
    </TooltipProvider></QueryClientProvider>);
    expect(screen.getByText("Anúncios no Mercado Livre — 01586")).toBeTruthy();
    expect(await screen.findByText("MLB222")).toBeTruthy();
    expect(screen.getByText("MLB111")).toBeTruthy();
    expect(screen.getByText("Pausado")).toBeTruthy();
    expect(screen.getByText(/24,90 → 19,90/)).toBeTruthy();
  });
});
