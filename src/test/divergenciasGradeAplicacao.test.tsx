import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DivergenciasGrade } from '@/components/acervo/DivergenciasGrade';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), rpc: vi.fn(), from: vi.fn(), dados: [] as Record<string, unknown>[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from, functions: { invoke: mocks.invoke } } }));
vi.mock('@/components/acesso/BotaoGuardado', () => ({ BotaoGuardado: ({ slug, rotuloAcao, contexto, ...props }: Record<string, unknown>) => <button {...props} /> }));
vi.mock('@/components/produto/CodProduto', () => ({ CodProduto: ({ chave }: { chave: string }) => <span>{chave}</span> }));
vi.mock('@/components/tabela/RodapePaginacao', () => ({ RodapePaginacao: () => null, DEFAULT_PAGE_SIZE: 20 }));
const celula = (sku: string, campo: string) => ({ sku, campo, cod_cadastro: sku, nome_comercial: 'Produto', fase: 'ativo', colecao: 'Coleção', rotulo_campo: campo, valor_destino: '84', valor_sncf: '92' });
function abrir(sistema: 'bling' | 'shopify') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={qc}><TooltipProvider><DivergenciasGrade sistema={sistema} filtrar={() => true} instrucao={() => 'Conferir campos'} /></TooltipProvider></QueryClientProvider></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.dados = [];
  mocks.from.mockImplementation(() => {
    const builder = { select: () => builder, order: () => builder, limit: () => Promise.resolve({ data: [{ criado_em: '2026-11-28T23:00:00Z' }], error: null }) }; return builder;
  });
  mocks.rpc.mockImplementation(() => {
    const builder = { order: () => builder, range: () => Promise.resolve({ data: mocks.dados, error: null }) }; return builder;
  });
});
describe('aplicação por célula', () => {
  it('Shopify faz prévia antes da confirmação e só envia Peso (g)', async () => {
    mocks.dados = [celula('A', 'Peso (g)'), celula('A', 'Preço')];
    mocks.invoke.mockImplementation(async (_fn, { body }) => {
      if (body.dry_run === false) { mocks.dados = [celula('A', 'Preço')]; return { data: { ok: true, resultados: [{ sku: 'A', status: 'corrigido' }] } }; }
      return { data: { ok: true, resultados: [{ sku: 'A', status: 'dry_run', de_para: [{ campo: 'Peso (g)', shopify: 84, novo: 92 }] }] } };
    });
    abrir('shopify');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar célula A Peso (g) shopify' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar (1 células)' }));
    await screen.findByRole('button', { name: 'Aplicar 1 células' });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenLastCalledWith('corrigir-produto-shopify', { body: { skus: ['A'], campos: ['Peso (g)'], dry_run: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar 1 células' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('corrigir-produto-shopify', { body: { skus: ['A'], campos: ['Peso (g)'], dry_run: false } });
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Selecionar célula A Peso (g) shopify' })).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula A Preço shopify' })).not.toBeChecked();
  });
  it('Bling só corrige o campo escolhido e preserva seleção em falha', async () => {
    mocks.dados = [celula('B', 'preco'), celula('B', 'gtin')];
    mocks.invoke.mockImplementation(async (_fn, { body }) => ({ data: { ok: true, resultados: [{ sku: 'B', status: body.acao === 'previa' ? 'tem_diferenca' : 'erro', erro: body.acao === 'corrigir' ? 'Bling recusou o preço' : undefined, de_para: [{ campo: 'preco', bling: 84, sncf: 92 }] }] } }));
    abrir('bling');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar célula B Preço bling' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar (1 células)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Aplicar 1 células' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-sync', { body: { skus: ['B'], campos: ['preco'], acao: 'corrigir' } });
    await waitFor(() => expect(screen.getAllByText('B: Bling recusou o preço').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula B Preço bling' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula B GTIN bling' })).not.toBeChecked();
  });
  it('Bling resolve GTIN e mantém Preço na grade sem enviar o produto inteiro', async () => {
    mocks.dados = [celula('C', 'preco'), celula('C', 'gtin')];
    mocks.invoke.mockImplementation(async (_fn, { body }) => {
      if (body.acao === 'corrigir') mocks.dados = [celula('C', 'preco')];
      return { data: { ok: true, resultados: [{ sku: 'C', status: body.acao === 'previa' ? 'tem_diferenca' : 'ok', de_para: [{ campo: 'gtin', bling: '84', sncf: '92' }] }] } };
    });
    abrir('bling');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar célula C GTIN bling' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar (1 células)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Aplicar 1 células' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-sync', { body: { skus: ['C'], campos: ['gtin'], acao: 'corrigir' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Selecionar célula C GTIN bling' })).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula C Preço bling' })).not.toBeChecked();
  });
});

describe.each([
  { sistema: 'shopify' as const, campo: 'Peso (g)', total: 181, teto: 50, levas: 4 },
  { sistema: 'bling' as const, campo: 'preco', total: 41, teto: 20, levas: 3 },
])('progresso por leva: $sistema', ({ sistema, campo, total, teto, levas }) => {
  it('atualiza células concluídas entre chamadas, sem mudar campos nem encerrar a confirmação', async () => {
    mocks.dados = Array.from({ length: total }, (_, i) => celula(`P${i}`, campo));
    const pendentes: { resolver: (r: unknown) => void; skus: string[] }[] = [];
    mocks.invoke.mockImplementation((_fn, { body }) => {
      if (body.dry_run === true || body.acao === 'previa') return Promise.resolve({ data: { ok: true, resultados: body.skus.map((sku: string) => ({ sku, status: sistema === 'bling' ? 'tem_diferenca' : 'dry_run' })) } });
      return new Promise(resolver => pendentes.push({ resolver, skus: body.skus }));
    });
    abrir(sistema);
    const todos = await screen.findByRole('checkbox', { name: `Selecionar todos do filtro ${sistema}` });
    await waitFor(() => expect(todos).toBeEnabled());
    fireEvent.click(todos);
    fireEvent.click(screen.getByRole('button', { name: `Aplicar (${total} células)` }));
    const confirmar = await screen.findByRole('button', { name: `Aplicar ${total} células` });
    expect(mocks.invoke).toHaveBeenCalledTimes(levas);
    fireEvent.click(confirmar);
    const dialog = within(screen.getByRole('dialog'));
    await waitFor(() => expect(pendentes).toHaveLength(1));
    expect(dialog.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    expect(dialog.getByRole('button', { name: 'Fechar' })).toBeDisabled();
    for (let i = 0; i < levas; i++) {
      await act(async () => {
        const lote = pendentes[i];
        lote.resolver({ data: { ok: true, resultados: lote.skus.map(sku => ({ sku, status: 'corrigido' })) } });
      });
      if (i < levas - 1) {
        await waitFor(() => expect(pendentes).toHaveLength(i + 2));
        expect(Number(dialog.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeCloseTo((i + 1) * teto / total * 100);
        expect(dialog.getByRole('button', { name: 'Fechar' })).toBeDisabled();
      }
    }
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Fechar' })).toBeEnabled());
    expect(mocks.invoke).toHaveBeenCalledTimes(levas * 2);
    expect(pendentes.flatMap(lote => lote.skus)).toEqual(mocks.dados.map(c => c.sku));
    const escritas = mocks.invoke.mock.calls.slice(levas);
    expect(escritas.every(([, { body }]) => body.campos.length === 1 && body.campos[0] === campo)).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Fechar' }));
    expect(screen.getByRole('checkbox', { name: `Selecionar todos do filtro ${sistema}` })).not.toBeChecked();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
