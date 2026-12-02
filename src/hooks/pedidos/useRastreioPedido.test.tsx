import { createElement, type PropsWithChildren } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { useRastreioPedido } from './useRastreioPedido';

const mocks = vi.hoisted(() => ({ vigente: null as unknown, antigo: { codigo_rastreio: 'AP595844710BR' } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (fonte: string) => {
  const query = {
    select: () => query, eq: () => query, order: () => query, limit: () => query,
    maybeSingle: () => Promise.resolve({ data: fonte === 'vw_pedido_rastreio_vigente' ? mocks.vigente : mocks.antigo, error: null }),
  };
  return query;
} } }));
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useRastreioPedido('pedido-reenviado'), {
    wrapper: ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children),
  });
}
beforeEach(() => { mocks.vigente = null; });
it('não exibe código antigo enquanto o reenvio não tem novo rastreio', async () => {
  const { result, unmount } = setup();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toBeNull();
  unmount();
});
it('exibe o novo rastreio vigente em vez do código histórico', async () => {
  mocks.vigente = { codigo_rastreio: 'AB123456789BR' };
  const { result, unmount } = setup();
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data?.codigo_rastreio).toBe('AB123456789BR');
  unmount();
});