import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFretesReposicaoSp } from "./useFretesReposicaoSp";
import { escolherFrete } from "@/lib/estoque/reposicaoSp";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: mocks.rpc, functions: { invoke: mocks.invoke } } }));

type Cotacao = { servico: string; codigo: string; preco: number | null; prazo_dias: number | null; erro: string | null; expresso: boolean; data_prevista: string | null; modo: string };
const pac: Cotacao = { servico: "PAC", codigo: "03298", preco: 20, prazo_dias: 6, erro: null, expresso: false, data_prevista: "2026-12-08", modo: "pac" };
const sedex: Cotacao = { servico: "SEDEX", codigo: "03220", preco: 40, prazo_dias: 2, erro: null, expresso: false, data_prevista: "2026-12-02", modo: "sedex" };
const clientes: QueryClient[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.from.mockImplementation((tabela: string) => {
    const data = tabela === "centro_distribuicao" ? [{ codigo: "XPM-SC", cep: "88000-000" }, { codigo: "SITE-SP", cep: "01000-000" }]
      : tabela === "transp_cotacao_api" ? { transportadora_id: "correios-id" }
      : tabela === "sncf_produtos" ? [{ sku: "A", preco_custo: 10 }] : [];
    const resultado = { data, error: null };
    const query = { select: vi.fn(), in: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), then: Promise.resolve(resultado).then.bind(Promise.resolve(resultado)) };
    query.select.mockReturnValue(query); query.in.mockReturnValue(query); query.eq.mockReturnValue(query); query.maybeSingle.mockResolvedValue(resultado);
    return query;
  });
  mocks.rpc.mockResolvedValue({ data: { peso_g: 1000, peso_incompleto: false }, error: null });
});
afterEach(() => { cleanup(); clientes.forEach(c => c.clear()); clientes.length = 0; });

async function cotar(cotacoes: Cotacao[]) {
  mocks.invoke.mockResolvedValue({ data: { ok: true, cotacoes }, error: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clientes.push(client);
  const { result } = renderHook(() => useFretesReposicaoSp([{ sku: "A", nome: "A", quantidade: 3 }], "SITE-SP", { comprimento: 30, largura: 20, altura: 10 }, true), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const data = result.current.data;
  if (!data) throw new Error("Cotação não retornou dados");
  return data;
}

describe("fretes de reposição SP", () => {
  it.each([
    ["SEDEX 10", "03158", "sedex10"],
    ["SEDEX 12", "03140", "sedex12"],
    ["SEDEX Hoje", "03204", "sedex_hoje"],
  ])("aceita %s com preço e mantém código com zero, modo e previsão", async (servico, codigo, modo) => {
    const { opcoes, avisos } = await cotar([{ ...sedex, servico, codigo, modo, expresso: true, preco: 60, prazo_dias: 1, data_prevista: "2026-12-01" }]);
    expect(opcoes).toEqual([{ chave: `correios-${servico}`, nome: `Correios · ${servico}`, transportadoraId: "correios-id", valor: 60, prazo: 1, servico, codigo, modo, expresso: true, dataPrevista: "2026-12-01" }]);
    expect(avisos).toEqual([]);
  });
  it.each(["Rota não atendida", "Disponível só até 11:00"])("expresso com erro %s vira aviso, mesmo com preço", async erro => {
    const { opcoes, avisos } = await cotar([{ ...sedex, servico: "SEDEX Hoje", codigo: "03204", expresso: true, erro }]);
    expect(opcoes).toEqual([]);
    expect(avisos).toEqual([`Correios SEDEX Hoje: ${erro}`]);
  });
  it("expresso sem preço vira aviso, sem opção alternativa", async () => {
    const { opcoes, avisos } = await cotar([{ ...sedex, servico: "SEDEX 10", codigo: "03158", expresso: true, preco: null }]);
    expect(opcoes).toEqual([]);
    expect(avisos).toEqual(["Correios SEDEX 10: sem valor"]);
  });
  it("PAC e SEDEX preservam preço, prazo, serviço e código", async () => {
    const { opcoes, avisos } = await cotar([sedex, pac]);
    expect(opcoes).toEqual([pac, sedex].map(c => ({ chave: `correios-${c.servico}`, nome: `Correios · ${c.servico}`, transportadoraId: "correios-id", valor: c.preco, prazo: c.prazo_dias, servico: c.servico, codigo: c.codigo, expresso: c.expresso, dataPrevista: c.data_prevista, modo: c.modo })));
    expect(avisos).toEqual([]);
  });
  it("urgente sugere menor prazo e carga menor valor, sem alterar a ordem alfabética", async () => {
    const { opcoes } = await cotar([sedex, { ...sedex, servico: "SEDEX 12", codigo: "03140", expresso: true, preco: 70, prazo_dias: 1 }, { ...sedex, servico: "SEDEX 10", codigo: "03158", expresso: true, preco: 60, prazo_dias: 1 }, pac]);
    expect(opcoes.map(o => o.servico)).toEqual(["PAC", "SEDEX", "SEDEX 10", "SEDEX 12"]);
    expect(escolherFrete(opcoes, "urgente")?.codigo).toBe("03158");
    expect(escolherFrete(opcoes, "carga")?.codigo).toBe("03298");
  });
});