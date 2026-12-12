import { beforeEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { MesaValidacao } from './MesaValidacao';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), pendentes: [{ apuracao_id: '' }] as unknown[], ultima: null as unknown, historicoErro: null as unknown }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: mocks }));
const linha = { apuracao_id: 'a1', vendedor_id: 'v1', representante: 'Representante teste', competencia: '2026-12-01', pedido: 'PED-TESTE', nf_numero: '000001', valor_calculado: 100, valor_devido: 90, desconto_pct: 20, ajuste_pp: 3, taxa_fixa_pct: 5, taxas: 'Lumier 10%→5%' };
function abrir() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidar = vi.spyOn(qc, 'invalidateQueries');
  render(<MemoryRouter><QueryClientProvider client={qc}><MesaValidacao /></QueryClientProvider></MemoryRouter>);
  return invalidar;
}
beforeEach(() => {
  cleanup(); vi.clearAllMocks();
  mocks.pendentes = [linha]; mocks.ultima = null; mocks.historicoErro = null;
  mocks.from.mockImplementation((tabela: string) => {
    if (tabela === 'comissao_apuracao' || tabela === 'profiles') {
      const query = { select: () => query, not: () => query, order: () => query, limit: () => query, eq: vi.fn(() => query),
        maybeSingle: () => Promise.resolve({ data: tabela === 'profiles' ? { full_name: 'Thomer Elkrief' } : mocks.ultima, error: mocks.historicoErro }) };
      return query;
    }
    const query = { select: () => query, order: () => query, range: () => Promise.resolve({ data: mocks.pendentes, error: null }) };
    return query;
  });
  mocks.rpc.mockResolvedValue({ data: { ok: true }, error: null });
});
it('ajuste usa valor devido inicial, aceita vírgula, exige motivo e manda valor correto à RPC', async () => {
  const invalidar = abrir();
  fireEvent.click(await screen.findByRole('button', { name: 'Ajustar' }));
  const dialogo = within(screen.getByRole('dialog'));
  expect(dialogo.getByLabelText('Comissão correta (R$)')).toHaveValue('90,00');
  fireEvent.change(dialogo.getByLabelText('Comissão correta (R$)'), { target: { value: '80,50' } });
  fireEvent.change(dialogo.getByLabelText('Motivo *'), { target: { value: '123456789' } });
  expect(dialogo.getByRole('button', { name: 'Confirmar ajuste' })).toBeDisabled();
  fireEvent.change(dialogo.getByLabelText('Motivo *'), { target: { value: '1234567890' } });
  fireEvent.click(dialogo.getByRole('button', { name: 'Confirmar ajuste' }));
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('fn_comissao_validar', { p_apuracao_id: 'a1', p_decisao: 'ajustar', p_valor: 80.5, p_motivo: '1234567890' }));
  await waitFor(() => expect(invalidar).toHaveBeenCalledTimes(4));
});
it('aprovação com ok false mantém diálogo e não invalida como se fosse sucesso', async () => {
  mocks.rpc.mockResolvedValue({ data: { ok: false, erro: 'Comissão já validada por outro usuário' }, error: null });
  const invalidar = abrir();
  fireEvent.click(await screen.findByRole('button', { name: 'Aprovar' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aprovar' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(invalidar).not.toHaveBeenCalled();
});
it('mostra a taxa fixa na régua e junto das taxas por linha', async () => {
  abrir();
  expect(await screen.findByText('taxa fixa 5%')).toBeInTheDocument();
  expect(screen.getByText('taxa fixa 5% · Lumier 10%→5%')).toBeInTheDocument();
  expect(screen.queryByText('3,0 p.p.')).not.toBeInTheDocument();
});
it('aprovação em grupo envia cada apuração somente após confirmação', async () => {
  abrir();
  fireEvent.click(await screen.findByRole('button', { name: 'Aprovar todos do representante' }));
  expect(mocks.rpc).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aprovar' }));
  await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('fn_comissao_validar', { p_apuracao_id: 'a1', p_decisao: 'aprovar', p_valor: 0, p_motivo: '' }));
});
it('mantém a mesa sem pendentes e busca o autor pelo user_id da última decisão', async () => {
  mocks.pendentes = [];
  mocks.ultima = { validado_em: '2026-12-11T17:29:22Z', validado_por: 'autor-validacao' };
  abrir();
  expect(await screen.findByText('Última validação: 11/12/2026 por Thomer Elkrief')).toBeInTheDocument();
  expect(screen.getByText('Nada aguardando validação')).toBeInTheDocument();
  expect(screen.getByText('Validação comercial (0)')).toBeInTheDocument();
  const perfil = mocks.from.mock.results[mocks.from.mock.calls.findIndex(([tabela]) => tabela === 'profiles')].value;
  expect(perfil.eq).toHaveBeenCalledWith('user_id', 'autor-validacao');
  expect(screen.queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument();
});
it('sem histórico não inventa data nem autor', async () => {
  mocks.pendentes = [];
  abrir();
  expect(await screen.findByText('Última validação: nenhuma registrada')).toBeInTheDocument();
  expect(mocks.from).not.toHaveBeenCalledWith('profiles');
});
it('falha no histórico mantém o card e informa o erro real', async () => {
  mocks.pendentes = []; mocks.historicoErro = { message: 'Leitura de histórico recusada' };
  abrir();
  expect(await screen.findByText(/Falha ao carregar última validação:.*Leitura de histórico recusada/)).toBeInTheDocument();
  expect(screen.getByText('Validação comercial (0)')).toBeInTheDocument();
  expect(screen.queryByText('Última validação: nenhuma registrada')).not.toBeInTheDocument();
});
it('com trabalho pendente não consulta o histórico vazio', async () => {
  abrir();
  await screen.findByRole('button', { name: 'Ajustar' });
  expect(mocks.from).not.toHaveBeenCalledWith('comissao_apuracao');
});
it('o card permanece visível enquanto carrega sem afirmar que está vazio', () => {
  mocks.from.mockImplementation(() => {
    const query = { select: () => query, order: () => query, range: () => new Promise(() => {}) };
    return query;
  });
  abrir();
  expect(screen.getByText('Validação comercial (0)')).toBeInTheDocument();
  expect(screen.getByText('Carregando validação comercial…')).toBeInTheDocument();
  expect(screen.queryByText('Nada aguardando validação')).not.toBeInTheDocument();
});
it('erro de pendências aparece dentro da Mesa, sem estado vazio falso', async () => {
  mocks.from.mockImplementation(() => {
    const query = { select: () => query, order: () => query, range: () => Promise.resolve({ data: null, error: { message: 'Consulta recusada' } }) };
    return query;
  });
  abrir();
  expect(await screen.findByText(/Falha ao carregar validação comercial:.*Consulta recusada/)).toBeInTheDocument();
  expect(screen.getByText('Validação comercial (0)')).toBeInTheDocument();
  expect(screen.queryByText('Nada aguardando validação')).not.toBeInTheDocument();
});
