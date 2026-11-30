import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";

const fake = vi.hoisted(() => {
  const acerto = { id: "acerto-1", numero: "ACE-202611-002", competencia: "2026-11-01", status: "confirmado", consignado_modelo: "consignacao_fiscal", nf_id: null as string | null, pedido_sintetico_id: "pedido-1", valor_total: 1378.33 };
  let registro: { status: string; numero: string | null; erro: string | null; bling_nfe_id: number | null } | null = null;
  const invoke = vi.fn();
  const success = vi.fn(), error = vi.fn();
  const from = (table: string) => {
    const rows = table === "consignado_acerto" ? [acerto]
      : table === "parceiros_comerciais" ? [{ id: "p1", razao_social: "Utilplast", consignado_modelo: "consignacao_fiscal" }]
      : table === "vw_conta_corrente_cliente" || table === "vw_consignado_limite" ? [{ parceiro_id: "p1", consignado_modelo: "consignacao_fiscal" }]
      : table === "trs_nf_direta" ? registro ? [registro] : []
      : table === "nfs_emitidas" && acerto.nf_id ? [{ id: "nf-1", numero: "000920" }] : [];
    const q: Record<string, unknown> = {};
    for (const method of ["select", "eq", "or", "in", "is", "neq", "gte", "lte", "order", "limit", "range"]) q[method] = () => q;
    q.maybeSingle = q.single = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    return q;
  };
  return { acerto, invoke, success, error, from, setRegistro: (r: typeof registro) => { registro = r; }, reset: () => { registro = null; acerto.nf_id = null; acerto.status = "confirmado"; acerto.consignado_modelo = "consignacao_fiscal"; invoke.mockReset(); success.mockReset(); error.mockReset(); } };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: fake.from, rpc: vi.fn(async () => ({ data: null, error: null })), functions: { invoke: fake.invoke },
  auth: { getUser: async () => ({ data: { user: { id: "u1" } } }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
} }));
vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.error } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, roles: ["super_admin"], profile: { full_name: "Sistemas", approved: true }, loading: false, approved: true, hasRole: () => true, hasAnyRole: () => true }) }));
import ConsignadoDetalhe, { podeEmitirNfAcerto } from "@/pages/Comercial/ConsignadoDetalhe";

const clients: QueryClient[] = [];
function abrir() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  render(<QueryClientProvider client={client}><TooltipProvider><MemoryRouter initialEntries={["/comercial/consignados/p1?secao=ciclo"]}><Routes><Route path="/comercial/consignados/:parceiroId" element={<ConsignadoDetalhe />} /></Routes></MemoryRouter></TooltipProvider></QueryClientProvider>);
  return client;
}
beforeEach(fake.reset);
afterEach(() => { cleanup(); clients.forEach(c => c.clear()); clients.length = 0; });

describe("NF de venda do acerto", () => {
  it("emissão só para acerto confirmado de consignação fiscal sem NF", () => {
    expect(podeEmitirNfAcerto(fake.acerto)).toBe(true);
    expect(podeEmitirNfAcerto({ ...fake.acerto, status: "rascunho" })).toBe(false);
    expect(podeEmitirNfAcerto({ ...fake.acerto, status: "liquidado" })).toBe(false);
  });
  it("não oferece emissão para venda com acerto nem venda fora", () => {
    expect(podeEmitirNfAcerto({ ...fake.acerto, consignado_modelo: "venda_com_acerto" })).toBe(false);
    expect(podeEmitirNfAcerto({ ...fake.acerto, consignado_modelo: "venda_fora" })).toBe(false);
  });
  it("NF já vinculada impede emissão", () => expect(podeEmitirNfAcerto({ ...fake.acerto, nf_id: "nf-1" })).toBe(false));
  it("envia só acerto_id à edge e lê o estado após atualizar as queries", async () => {
    fake.invoke.mockImplementation(async () => { fake.setRegistro({ status: "transmitida", numero: "001200", erro: null, bling_nfe_id: 1200 }); return { data: { ok: true, status: "transmitida", numero: "001200" }, error: null }; });
    const client = abrir();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(await screen.findByRole("button", { name: "Emitir NF de venda" }));
    await waitFor(() => expect(fake.invoke).toHaveBeenCalledWith("acerto-consignado-gerar-nf", { body: { acerto_id: "acerto-1" } }));
    await waitFor(() => expect(client.getQueryData(["consignado-nf-direta", "pedido-1"])).toMatchObject({ status: "transmitida", bling_nfe_id: 1200 }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["consignado-acertos"] });
    expect(fake.success).toHaveBeenCalled();
  });
  it("falha preserva mensagem real da edge e permite retomar no mesmo acerto", async () => {
    fake.setRegistro({ status: "erro", numero: null, erro: "Bling indisponível", bling_nfe_id: null });
    fake.invoke.mockResolvedValue({ data: null, error: { message: "Edge returned non-2xx", context: { status: 502, json: async () => ({ erro: "SKU A sem origem fiscal" }) } } });
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(fake.error).toHaveBeenCalledWith("Falha ao emitir NF de venda", { description: "SKU A sem origem fiscal" }));
    expect(fake.invoke).toHaveBeenCalledWith("acerto-consignado-gerar-nf", { body: { acerto_id: "acerto-1" } });
  });
});
