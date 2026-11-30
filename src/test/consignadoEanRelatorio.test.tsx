import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";

// EAN-RESOLVE: o relatório do parceiro traz o código interno DELE na primeira
// coluna e o nosso código de barras embaixo. A leitura por IA devolve `ean`, e a
// análise tem de levar esse `ean` até a RPC — se o texto for achatado e
// reparseado, o 4º degrau de resolução (sncf_produtos.ean) nunca é tentado.
const fake = vi.hoisted(() => {
  const rpcCalls: { name: string; args: any }[] = [];
  const rascunho = {
    id: "acerto-1",
    status: "rascunho",
    numero: "AC-1",
    valor_total: 0,
    periodo_inicio: null,
    periodo_fim: null,
  };
  const parceiro = {
    id: "p1",
    nome_fantasia: "Utilplast",
    regime_consignado: true,
    consignado_modelo: "venda_com_acerto",
  };
  const lido = {
    periodo_inicio: "2026-11-01",
    periodo_fim: "2026-11-30",
    itens: [{ codigo: "65228", ean: "0631911280252", quantidade: 2 }],
    devolucoes: [],
    nome_arquivo: "relatorio.png",
    modelo_usado: "google/gemini-3.8-flash",
  };
  const previa = {
    ok: true,
    pronto: true,
    n_linhas: 1,
    valor_total: 11.26,
    linhas: [
      {
        codigo_informado: "65228",
        sku: "PRTJANGD.PL.23/01522",
        descricao: "Prato Jangada Palha, 23 cm",
        quantidade: 2,
        valor_unitario: 5.63,
        valor_total: 11.26,
        enviado: 66,
        devolvido: 0,
        ja_reportado: 13,
        disponivel: 53,
        diag: "ok",
      },
    ],
    devolucoes: [],
    n_devolucoes: 0,
    valor_abatimento: 0,
    a_pagar: 11.26,
  };

  const mk = (rows: unknown[]) => {
    const q: any = {
      select: () => q,
      eq: () => q,
      or: () => q,
      in: () => q,
      is: () => q,
      neq: () => q,
      gte: () => q,
      lte: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: () => Promise.resolve({ data: (rows as any[])[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: (rows as any[])[0] ?? null, error: null }),
      then: (res: any, rej: any) => Promise.resolve({ data: rows, error: null }).then(res, rej),
    };
    return q;
  };

  const supabase: any = {
    from: (t: string) =>
      mk(t === "consignado_acerto" ? [rascunho] : t === "parceiros_comerciais" ? [parceiro] : []),
    rpc: (name: string, args: any) => {
      rpcCalls.push({ name, args });
      if (name === "resolver_reporte_consignado") return Promise.resolve({ data: previa, error: null });
      return Promise.resolve({ data: null, error: null });
    },
    functions: {
      invoke: (name: string, _opts: any) =>
        Promise.resolve({ data: name === "ler-relatorio-consignado" ? lido : null, error: null }),
    },
    storage: { from: () => ({ upload: () => Promise.resolve({ data: null, error: null }) }) },
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: "u1", email: "sistemas@fetely.com.br" } }, error: null }),
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    channel: () => ({ on: () => ({}), subscribe: () => ({ unsubscribe: () => {} }) }),
    realtime: { removeChannel: () => {} },
  };

  return {
    supabase,
    rpcCalls,
    reset: () => {
      rpcCalls.length = 0;
    },
    resolver: () => rpcCalls.find((c) => c.name === "resolver_reporte_consignado"),
  };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: fake.supabase }));

// A tela confere ação via useAuth; no teste o operador é super_admin, então a
// checagem nem chega a chamar RPC.
vi.mock("@/contexts/AuthContext", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    session: null,
    user: { id: "u1", email: "sistemas@fetely.com.br" },
    roles: ["super_admin"],
    profile: { full_name: "Sistemas", avatar_url: null, department: null, position: null, approved: true },
    loading: false,
    approved: true,
    signOut: async () => {},
    hasRole: () => true,
    hasAnyRole: () => true,
  }),
}));

import ConsignadoDetalhe from "@/pages/Comercial/ConsignadoDetalhe";

function abrir() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/comercial/consignados/p1?secao=ciclo"]}>
          <Routes>
            <Route path="/comercial/consignados/:parceiroId" element={<ConsignadoDetalhe />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

async function abrirModal() {
  await abrir();
  // A aba "Ciclo de acerto" vem pela URL (?secao=ciclo) — o bloco do acerto e o
  // botão de importar só existem lá.
  fireEvent.click(await screen.findByText("Importar relatório"));
}

beforeEach(() => fake.reset());

describe("importar relatório do consignado — EAN-RESOLVE", () => {
  it("leva o ean lido do arquivo até a RPC, sem achatá-lo em texto", async () => {
    await abrirModal();

    const input = document.getElementById("import-arquivo") as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], "relatorio.png", { type: "image/png" });
    (file as any).arrayBuffer = async () => new Uint8Array([1, 2, 3]).buffer;
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByText("Ler arquivo"));

    await waitFor(() => expect(fake.resolver()).toBeTruthy());
    expect(fake.resolver()!.args.p_itens).toEqual([
      { codigo: "65228", ean: "0631911280252", quantidade: 2 },
    ]);
    // A prévia continua mostrando o código do parceiro e o nosso SKU resolvido.
    expect(await screen.findByText("65228")).toBeTruthy();
    expect(screen.getByText("PRTJANGD.PL.23/01522")).toBeTruthy();
  });

  it("no modo colar texto, segue analisando sem ean", async () => {
    await abrirModal();

    fireEvent.click(screen.getByText("Colar texto"));
    const ta = document.getElementById("import-texto") as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "65228\t2" } });
    fireEvent.click(screen.getByText("Analisar"));

    await waitFor(() => expect(fake.resolver()).toBeTruthy());
    expect(fake.resolver()!.args.p_itens).toEqual([{ codigo: "65228", quantidade: 2 }]);
  });
});
