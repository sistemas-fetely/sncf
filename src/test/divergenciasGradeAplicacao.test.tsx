import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DivergenciasGrade } from '@/components/acervo/DivergenciasGrade';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), rpc: vi.fn(), dados: [] as Record<string, unknown>[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: mocks.rpc, functions: { invoke: mocks.invoke } } }));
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
    await screen.findByRole('button', { name: 'Confirmar aplicação' });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenLastCalledWith('corrigir-produto-shopify', { body: { skus: ['A'], campos: ['Peso (g)'], dry_run: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar aplicação' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('corrigir-produto-shopify', { body: { skus: ['A'], campos: ['Peso (g)'], dry_run: false } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Selecionar célula A Peso (g) shopify' })).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula A Preço shopify' })).not.toBeChecked();
  });
  it('Bling só corrige o campo escolhido e preserva seleção em falha', async () => {
    mocks.dados = [celula('B', 'preco'), celula('B', 'gtin')];
    mocks.invoke.mockImplementation(async (_fn, { body }) => ({ data: { ok: true, resultados: [{ sku: 'B', status: body.acao === 'previa' ? 'tem_diferenca' : 'erro', erro: body.acao === 'corrigir' ? 'Bling recusou o preço' : undefined, de_para: [{ campo: 'preco', bling: 84, sncf: 92 }] }] } }));
    abrir('bling');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar célula B Preço bling' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar (1 células)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar aplicação' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-sync', { body: { skus: ['B'], campos: ['preco'], acao: 'corrigir' } });
    await waitFor(() => expect(screen.getAllByText('B: Bling recusou o preço').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar aplicação' }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-sync', { body: { skus: ['C'], campos: ['gtin'], acao: 'corrigir' } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Selecionar célula C GTIN bling' })).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: 'Selecionar célula C Preço bling' })).not.toBeChecked();
  });
});