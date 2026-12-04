import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EtiquetaMarketplace } from "@/lib/logistica/etiquetaMarketplace";

const mocks = vi.hoisted(() => ({
  buscar: vi.fn(), renderizar: vi.fn(), erro: vi.fn(),
}));
vi.mock("./buscarEtiquetaMarketplace", () => ({ buscarEtiquetaMarketplace: mocks.buscar }));
vi.mock("./useMesaSp", () => ({ renderizarZplPng: mocks.renderizar }));
vi.mock("sonner", () => ({ toast: { error: mocks.erro } }));
import { AcoesEtiquetaMarketplace } from "./AcoesEtiquetaMarketplace";

const base: EtiquetaMarketplace = { ok: true, bling_pedido_id: "123", formato: "ZPL", zpl: "^XA^XZ^XA^XZ", arquivos: [] };
function janelaFalsa() {
  return { closed: false, close: vi.fn(), print: vi.fn(), location: { href: "" }, document: { write: vi.fn(), close: vi.fn() } };
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:etiqueta") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("alternativas da etiqueta marketplace", () => {
  it("prévia busca ZPL e mostra todas as páginas sem abrir janela", async () => {
    mocks.buscar.mockResolvedValue(base);
    mocks.renderizar.mockResolvedValue(["data:image/png;base64,MQ==", "data:image/png;base64,Mg=="]);
    const abrir = vi.spyOn(window, "open");
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Prévia" }));
    expect(await screen.findByAltText("Página 2 de 2")).toBeInTheDocument();
    expect(mocks.buscar).toHaveBeenCalledExactlyOnceWith("pedido-1", "ZPL");
    expect(mocks.renderizar).toHaveBeenCalledExactlyOnceWith(base.zpl, 100, 150);
    expect(abrir).not.toHaveBeenCalled();
  });

  it("imprime o ZPL como etiquetas 100x150 mm no canto de uma folha A4", async () => {
    mocks.buscar.mockResolvedValue(base);
    mocks.renderizar.mockResolvedValue(["data:image/png;base64,MQ==", "data:image/png;base64,Mg=="]);
    const janela = janelaFalsa();
    vi.spyOn(window, "open").mockReturnValue(janela as unknown as Window);
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Imprimir em outra impressora" }));
    await waitFor(() => expect(janela.document.write).toHaveBeenCalledTimes(1));
    const html = janela.document.write.mock.calls[0][0] as string;
    expect(mocks.buscar).toHaveBeenCalledExactlyOnceWith("pedido-1", "ZPL");
    expect(mocks.renderizar).toHaveBeenCalledExactlyOnceWith(base.zpl, 100, 150);
    expect(html).toContain("@page{size:A4 portrait;margin:0}");
    expect(html.match(/<div class="pg">/g)).toHaveLength(2);
    expect(html).toContain(".pg img{width:87mm;height:130.5mm;display:block}");
    expect(html).toContain(".pg + .pg{page-break-before:always}");
    expect(html).not.toContain("page-break-after");
    expect(html).toContain("window.print()");
    expect(janela.location.href).toBe("");
  });

  it("sem ZPL, abre o PDF do Bling sem impressão automática", async () => {
    mocks.buscar.mockResolvedValue({ ...base, formato: "PDF", zpl: undefined, pdf_base64: "JVBERg==" });
    const janela = janelaFalsa();
    vi.spyOn(window, "open").mockReturnValue(janela as unknown as Window);
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Imprimir em outra impressora" }));
    await waitFor(() => expect(janela.location.href).toBe("blob:etiqueta"));
    expect(janela.document.write).not.toHaveBeenCalled();
    expect(mocks.renderizar).not.toHaveBeenCalled();
    expect(janela.close).not.toHaveBeenCalled();
  });

  it("bloqueios impedem prévia e PDF", () => {
    const abrir = vi.spyOn(window, "open");
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" disabled />);
    expect(screen.getByRole("button", { name: "Prévia" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Imprimir em outra impressora" })).toBeDisabled();
    expect(mocks.buscar).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });
});
