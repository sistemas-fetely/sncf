import { describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { ResumoProjecao, ProjecaoNatureza, StatusConferencia, desvioPct } from './ConferenciaFaturaXpm';
import { conferirImportacao } from '../../../../../supabase/functions/importar-fatura-xpm/conferencia';
afterEach(cleanup);
describe('conferência automática', () => {
  it('não confere simulação', async () => {
    const executar = vi.fn();
    expect(await conferirImportacao(true, executar, [])).toBeNull();
    expect(executar).not.toHaveBeenCalled();
  });
  it('devolve a conferência real e preserva a importação em erro', async () => {
    expect(await conferirImportacao(false, async () => ({ data: { ok: true }, error: null }), [])).toEqual({ ok: true });
    const avisos: string[] = [];
    expect(await conferirImportacao(false, async () => ({ data: null, error: { message: 'falha de medição' } }), avisos)).toBeNull();
    expect(avisos).toEqual(['Conferência automática falhou: falha de medição']);
  });
  it('preserva também falhas de transporte', async () => {
    const avisos: string[] = [];
    await conferirImportacao(false, async () => { throw new Error('indisponível'); }, avisos);
    expect(avisos).toEqual(['Conferência automática falhou: indisponível']);
  });
});
it('exibe foto reconstruída, valores e pontos percentuais sem multiplicar', () => {
  const foto = { proj_total: 100, real_total: 110, dif_total: 10, dif_total_pct: 10, foto_origem: 'reconstruida', proj_mensal: 100, dif_mensal: 10 } as any;
  render(<><ResumoProjecao foto={foto} /><ProjecaoNatureza foto={foto} natureza="mensal" /></>);
  expect(screen.getByText('projeção reconstruída')).toBeTruthy();
  expect(screen.getByText(/proj\./)).toHaveTextContent('+R$ 10,00');
  expect(desvioPct(10)).toBe('+10,0%');
});
it('sem foto não exibe resumo nem projeção', () => {
  const { container } = render(<><ResumoProjecao /><ProjecaoNatureza natureza="venda" /></>);
  expect(container.textContent).toBe('');
});
it('exibe status e medição quando divergente', () => {
  render(<StatusConferencia linha={{ status: 'divergente', qtde_medida: 20, divergencia_valor: 5, fonte_medida: 'expedição' }} />);
  expect(screen.getByText('divergente')).toBeTruthy();
  expect(screen.getByText(/medido 20/)).toHaveTextContent('+R$ 5,00');
});

it.each(['Qtde. atendida', 'QTDEUNIDADE', 'Qtde SKU'])('lê quantidade de Expedição com cabeçalho %s', async (cabecalho) => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const ts = await import('typescript');
  const codigo = readFileSync('supabase/functions/importar-fatura-xpm/index.ts', 'utf8')
    .split('// ---------- principal ----------')[0].replace(/^import .*;\n/gm, '');
  const js = ts.transpileModule(`${codigo}\nlerTabela([["Pedido de venda", "${cabecalho}", "Qtde SKU"], ["VD-1", 42, 3]], "exp");`, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;
  const linhas = runInNewContext(js, { Response });
  expect(linhas[0].qtde).toBe(42);
});
