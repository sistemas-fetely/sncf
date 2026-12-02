import { BlingHttpError, type BlingClient } from '../_shared/bling/bling-client.ts';
import { motivoSaldo, type Alvo } from './alvos.ts';

export type Item = Alvo & { resultado: string; mensagem: string | null };
type Dependencias = {
  client: Pick<BlingClient, 'get' | 'delete' | 'put'>;
  ritmo: () => Promise<void>;
  // deno-lint-ignore no-explicit-any
  espelhar: (id: number, resultado: 'excluido' | 'inativado', atual: any) => Promise<void>;
};

export async function removerAlvo(alvo: Alvo, dryRun: boolean, deps: Dependencias, permitirSaldo = false): Promise<Item> {
  const item: Item = { ...alvo, resultado: '', mensagem: null };
  try {
    await deps.ritmo();
    const atual = (await deps.client.get(`/produtos/${alvo.bling_produto_id}`))?.data;
    if (!atual?.id || String(atual.id) !== String(alvo.bling_produto_id)) throw new Error('GET /produtos retornou card ausente ou divergente');
    if (atual.codigo !== alvo.codigo) {
      return { ...item, resultado: 'pulado', mensagem: `Código no Bling mudou: "${atual.codigo ?? ''}"` };
    }
    const saldo = atual.estoque?.saldoVirtualTotal;
    const motivo = motivoSaldo(saldo, permitirSaldo);
    if (motivo) return { ...item, resultado: 'pulado', mensagem: motivo };
    if (permitirSaldo && saldo > 0) item.mensagem = `saldo no Bling: ${saldo} (permitido)`;
    if (dryRun) return { ...item, resultado: 'simulado' };
    await deps.ritmo();
    try {
      await deps.client.delete(`/produtos/${alvo.bling_produto_id}`, { retry: false });
      item.resultado = 'excluido';
    } catch (e) {
      if (!(e instanceof BlingHttpError) || e.status < 400 || e.status >= 500) throw e;
      await deps.ritmo();
      await deps.client.put(`/produtos/${alvo.bling_produto_id}`, { ...atual, situacao: 'I' }, { retry: false });
      item.resultado = 'inativado';
      item.mensagem = [item.mensagem, `DELETE recusado (Bling ${e.status}): ${e.corpo.slice(0, 400)}`].filter(Boolean).join('; ');
    }
    await deps.espelhar(alvo.bling_produto_id, item.resultado as 'excluido' | 'inativado', atual);
  } catch (e) {
    const mensagem = e instanceof BlingHttpError ? `Bling ${e.status}: ${e.corpo.slice(0, 400)}` : e instanceof Error ? e.message : String(e);
    item.mensagem = item.resultado ? `${item.mensagem ?? ''} Falha após ${item.resultado}: ${mensagem}`.trim() : [item.mensagem, mensagem].filter(Boolean).join('; ');
    if (!item.resultado) item.resultado = 'erro';
  }
  return item;
}