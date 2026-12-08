import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BotaoTrocaCd, motivoInicialTrocaCd } from './BotaoTrocaCd';
const { rpc, erro } = vi.hoisted(() => ({ rpc: vi.fn(), erro: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('sonner', () => ({ toast: { error: erro } }));
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); rpc.mockResolvedValue({ data: { pode: true, destinos: [] }, error: null }); });
function montar(motivoInicial?: string) {
  const trocar = vi.fn(), linha = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><div onClick={linha}><BotaoTrocaCd variante="icone" pedidoId="pedido-1" onTrocar={trocar} motivoInicial={motivoInicial} /></div></QueryClientProvider>);
  return { trocar, linha, botao: screen.getByRole('button', { name: 'Trocar CD' }) };
}
it('não consulta ao montar e consulta no clique sem abrir a linha', async () => {
  const { botao, trocar, linha } = montar();
  expect(rpc).not.toHaveBeenCalled();
  expect(botao).toBeEnabled();
  fireEvent.click(botao);
  await waitFor(() => expect(trocar).toHaveBeenCalledOnce());
  expect(rpc).toHaveBeenCalledWith('fn_pedido_troca_cd_estado', { p_pedido_id: 'pedido-1' });
  expect(linha).not.toHaveBeenCalled();
});
it.each(['mouse', 'foco'])('consulta sob demanda por %s e desabilita após bloqueio', async (modo) => {
  rpc.mockResolvedValue({ data: { pode: false, motivo_bloqueio: 'NF fora do prazo' }, error: null });
  const { botao, trocar } = montar();
  if (modo === 'mouse') fireEvent.mouseEnter(botao.parentElement!); else fireEvent.focus(botao);
  await waitFor(() => expect(botao).toBeDisabled());
  expect(trocar).not.toHaveBeenCalled();
});
it('no clique bloqueado pela RPC mostra motivo sem abrir diálogo', async () => {
  rpc.mockResolvedValue({ data: { pode: false, motivo_bloqueio: 'Pedido preso na XPM' }, error: null });
  const { botao, trocar } = montar();
  fireEvent.click(botao);
  await waitFor(() => expect(erro).toHaveBeenCalledWith('Pedido preso na XPM'));
  expect(trocar).not.toHaveBeenCalled();
});
it('estado final local fica desabilitado sem consultar', () => {
  const { botao } = montar('Pedido entregue');
  fireEvent.mouseEnter(botao.parentElement!);
  fireEvent.focus(botao.parentElement!);
  expect(botao).toBeDisabled();
  expect(rpc).not.toHaveBeenCalled();
});
it.each(['cancelado', 'entregue', 'em_transporte', 'em_transito', 'finalizado'])('triagem da lista bloqueia %s', (estagio) => {
  expect(motivoInicialTrocaCd({ estagio })).not.toBeNull();
});
it('triagem libera pedido descido mas não finalizado e bloqueia cancelamento por fato', () => {
  expect(motivoInicialTrocaCd({ situacao: 'aguardando_nf', estagio: 'faturado' })).toBeNull();
  expect(motivoInicialTrocaCd({ cancelado_em: '2026-12-08' })).not.toBeNull();
});
it('variante original da gaveta continua consultando ao montar', async () => {
  render(<QueryClientProvider client={new QueryClient()}><BotaoTrocaCd pedidoId="gaveta-1" onTrocar={vi.fn()} /></QueryClientProvider>);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('fn_pedido_troca_cd_estado', { p_pedido_id: 'gaveta-1' }));
});
