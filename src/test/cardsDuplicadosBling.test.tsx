import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CardsDuplicadosBling } from '@/components/acervo/CardsDuplicadosBling';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), from: vi.fn(), dados: [] as Record<string, unknown>[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from, functions: { invoke: mocks.invoke } } }));
vi.mock('@/components/acesso/BotaoGuardado', () => ({ BotaoGuardado: ({ slug, rotuloAcao, contexto, ...props }: Record<string, unknown>) => <button {...props} /> }));
vi.mock('@/components/produto/CodProduto', () => ({ CodProduto: ({ chave }: { chave: string }) => <span>{chave}</span> }));

const produto = (cod: string) => ({ cod_cadastro: cod, sku: `SKU/${cod}`, nome_comercial: `Produto ${cod}`, fase: 'ativo', colecao: 'Coleção', bling_n_cards: 2 });
const previa = (cods: string[]) => ({
  ok: true, dry_run: true,
  resumo: { produtos: cods.length, cards: cods.length, inativaria: cods.length, inativados: 0, bloqueados: 0, ja_inativos: 0, erros: 0 },
  itens: cods.map((cod, i) => ({ cod_cadastro: cod, sku: `SKU/${cod}`, nome_comercial: `Produto ${cod}`, oficial: { bling_id: `${i + 10}`, codigo: cod, nome: 'Card oficial' }, duplicados: [{ bling_id: `${i + 20}`, codigo: `SKU/${cod}`, nome: 'Card duplicado', saldo: 0, situacao: 'A', pode: true, resultado: 'inativaria', motivos: [], documentos: [] }] })),
});
function abrir() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={qc}><CardsDuplicadosBling filtrar={() => true} /></QueryClientProvider></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dados = [produto('01853')];
  mocks.from.mockImplementation(() => {
    const builder = { select: () => builder, gt: () => builder, order: () => builder, range: () => Promise.resolve({ data: mocks.dados, error: null }) };
    return builder;
  });
  mocks.invoke.mockImplementation((_fn, { body }) => Promise.resolve({ data: previa(body.cods) }));
});

describe('inativação de cards duplicados', () => {
  it('ação por linha exige prévia e mostra oficial e duplicado antes de executar', async () => {
    abrir();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Inativar' }))[0]);
    await screen.findByText('Card oficial');
    expect(screen.getByText('Card duplicado')).toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-inativar-duplicado', { body: { cods: ['01853'], dry_run: true } });
    mocks.invoke.mockImplementation((_fn, { body }) => Promise.resolve({ data: { ...previa(body.cods), dry_run: false, resumo: { ...previa(body.cods).resumo, inativaria: 0, inativados: 1 }, itens: previa(body.cods).itens.map((i) => ({ ...i, duplicados: i.duplicados.map((c) => ({ ...c, resultado: 'inativado' })) })) } }));
    fireEvent.click(screen.getByRole('button', { name: 'Inativar 1 card(s)' }));
    await screen.findByText('Resultado da inativação');
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-inativar-duplicado', { body: { cods: ['01853'], dry_run: false, cards: ['20'] } });
  });

  it('ação em massa usa a mesma prévia e envia todos os códigos selecionados', async () => {
    mocks.dados = [produto('01853'), produto('01854')];
    abrir();
    const todos = await screen.findByRole('checkbox', { name: 'Selecionar todos os cards duplicados' });
    await waitFor(() => expect(todos).toBeEnabled());
    fireEvent.click(todos);
    fireEvent.click(screen.getByRole('button', { name: 'Inativar duplicados (2)' }));
    await screen.findByRole('button', { name: 'Inativar 2 card(s)' });
    expect(mocks.invoke).toHaveBeenLastCalledWith('bling-produto-inativar-duplicado', { body: { cods: ['01853', '01854'], dry_run: true } });
  });
});

import { motivoLegivel } from '@/components/acervo/CardsDuplicadosBling';
describe('motivoLegivel', () => {
  it('traduz o 429 do Bling', () => {
    expect(motivoLegivel('Bling 429: {"error":{"type":"TOO_MANY_REQUESTS"}}')).toBe('Limite do Bling — tente de novo.');
    expect(motivoLegivel('Saldo no Bling: 3 (exige zero).')).toBe('Saldo no Bling: 3 (exige zero).');
  });
});
