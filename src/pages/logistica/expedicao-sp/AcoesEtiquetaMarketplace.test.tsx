import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EtiquetaMarketplace } from "@/lib/logistica/etiquetaMarketplace";

const mocks = vi.hoisted(() => ({
  buscar: vi.fn(), renderizar: vi.fn(), erro: vi.fn(),
  pdf: { addPage: vi.fn(), addImage: vi.fn(), output: vi.fn() },
}));
vi.mock("./buscarEtiquetaMarketplace", () => ({ buscarEtiquetaMarketplace: mocks.buscar }));
vi.mock("./useMesaSp", () => ({ renderizarZplPng: mocks.renderizar }));
vi.mock("jspdf", () => ({ jsPDF: vi.fn(() => mocks.pdf) }));
vi.mock("sonner", () => ({ toast: { error: mocks.erro } }));
import { AcoesEtiquetaMarketplace } from "./AcoesEtiquetaMarketplace";

const base: EtiquetaMarketplace = { ok: true, bling_pedido_id: "123", formato: "ZPL", zpl: "^XA^XZ^XA^XZ", arquivos: [] };
function janelaFalsa() {
  return { closed: false, close: vi.fn(), print: vi.fn(), location: { href: "" } };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pdf.output.mockReturnValue(new Blob(["pdf"], { type: "application/pdf" }));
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

  it("abre o PDF oficial sem disparar impressão automática", async () => {
    mocks.buscar.mockResolvedValue({ ...base, formato: "PDF", pdf_base64: "JVBERg==" });
    const janela = janelaFalsa();
    vi.spyOn(window, "open").mockReturnValue(janela as unknown as Window);
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir PDF" }));
    await waitFor(() => expect(janela.location.href).toBe("blob:etiqueta"));
    expect(mocks.buscar).toHaveBeenCalledExactlyOnceWith("pedido-1", "PDF");
    expect(janela.print).not.toHaveBeenCalled();
    expect(janela.close).not.toHaveBeenCalled();
  });

  it("converte o ZPL devolvido ao pedir PDF em um documento 100x150 mm", async () => {
    mocks.buscar.mockResolvedValue(base);
    mocks.renderizar.mockResolvedValue(["data:image/png;base64,MQ==", "data:image/png;base64,Mg=="]);
    const janela = janelaFalsa();
    vi.spyOn(window, "open").mockReturnValue(janela as unknown as Window);
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir PDF" }));
    await waitFor(() => expect(janela.location.href).toBe("blob:etiqueta"));
    expect(mocks.renderizar).toHaveBeenCalledExactlyOnceWith(base.zpl, 100, 150);
    expect(mocks.pdf.addPage).toHaveBeenCalledExactlyOnceWith([100, 150], "portrait");
    expect(mocks.pdf.addImage).toHaveBeenCalledTimes(2);
  });

  it("bloqueios impedem prévia e PDF", () => {
    const abrir = vi.spyOn(window, "open");
    render(<AcoesEtiquetaMarketplace pedidoId="pedido-1" disabled />);
    expect(screen.getByRole("button", { name: "Prévia" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Abrir PDF" })).toBeDisabled();
    expect(mocks.buscar).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });
});
