import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { AtualizacaoCatalogoDia } from "./AtualizacaoCatalogoDia";

const { invoke, createSignedUrl } = vi.hoisted(() => ({
  invoke: vi.fn(),
  createSignedUrl: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke },
    storage: { from: () => ({ createSignedUrl }) },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/components/acesso/BotaoGuardado", () => ({
  BotaoGuardado: ({ slug: _slug, rotuloAcao: _rotulo, ...props }: Record<string, unknown>) => <button {...props} />,
}));

vi.mock("@/components/ui/tabs", () => ({
  TabsContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/hooks/useAlertasNfCatalogo", () => ({
  useAlertasNfCatalogo: () => ({ data: [], isLoading: false, isSuccess: true, error: null }),
}));

vi.mock("@/hooks/useCatalogoLeitura", () => ({
  useCatalogoLeitura: () => ({
    ultima: {
      data: {
        id: "leitura-1",
        status: "aplicada_parcial",
        lida_em: "2026-12-05T20:54:00Z",
        storage_path: "oficial/catalogo.xlsx",
        totais: { mudanca: 0, conflito: 0, erro: 0, sem_cadastro: 0 },
      },
      isLoading: false,
      error: null,
    },
    referencia: { data: null, isLoading: false, isSuccess: true, error: null },
    lista: { data: [], isLoading: false, isSuccess: true, error: null },
  }),
}));

vi.mock("@tanstack/react-query", async importOriginal => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  const dados: Record<string, unknown> = {
    "catalogo-dimensoes-automaticas": 0,
    "catalogo-colecoes-dim": [],
    "produto-fase-dim": [],
    "catalogo-planilha-rotulos": [],
    "catalogo-planilha-nomes": { nomes: {}, info: {} },
  };
  return {
    ...actual,
    useQuery: (opcoes: { queryKey: unknown[] }) => ({
      data: dados[String(opcoes.queryKey[0])],
      isLoading: false,
      isSuccess: true,
      error: null,
    }),
  };
});

function renderizar() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const resultado = render(<MemoryRouter><QueryClientProvider client={qc}><AtualizacaoCatalogoDia /></QueryClientProvider></MemoryRouter>);
  return { qc, ...resultado };
}

describe("AtualizacaoCatalogoDia — ações do cabeçalho", () => {
  beforeEach(() => {
    invoke.mockReset();
    createSignedUrl.mockReset();
    invoke.mockResolvedValue({ data: { ok: true, status: "comparada" }, error: null });
    createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://arquivo.test/catalogo.xlsx" }, error: null });
    vi.spyOn(window, "open").mockImplementation(() => null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("Ler agora sempre compara, mesmo quando o arquivo não mudou", async () => {
    const { qc } = renderizar();

    fireEvent.click(screen.getByRole("button", { name: "Ler agora" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("catalogo-planilha-ler", {
      body: { acao: "ler", reprocessar: true },
    }));
    qc.clear();
  });

  it("arquivo lido abre a URL assinada do arquivo da última leitura", async () => {
    const { qc } = renderizar();

    fireEvent.click(screen.getByRole("button", { name: "arquivo lido" }));

    await waitFor(() => expect(createSignedUrl).toHaveBeenCalledWith("oficial/catalogo.xlsx", 300));
    expect(window.open).toHaveBeenCalledWith("https://arquivo.test/catalogo.xlsx", "_blank", "noopener,noreferrer");
    qc.clear();
  });
});
