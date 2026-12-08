// Bling aceita 3 req/s: ritmo de 400 ms entre chamadas (~2,5/s) e nova tentativa com espera crescente
// SÓ em 429 (o Bling recusou sem executar, então repetir o PUT é seguro). Outros erros sobem na hora.
import { BlingHttpError } from '../_shared/bling/bling-client.ts';

type Cliente = { get: (e: string) => Promise<any>; put: (e: string, b: unknown, o?: { retry?: boolean }) => Promise<any> };
export const INTERVALO_MS = 400;
export const ESPERAS_429_MS = [1000, 2000, 4000, 8000];

export const eLimiteBling = (e: unknown) =>
  (e instanceof BlingHttpError && e.status === 429) || /\b429\b|TOO_MANY_REQUESTS/i.test(e instanceof Error ? e.message : String(e));

export function clienteComLimite<C extends Cliente>(client: C, dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), agora = () => Date.now()) {
  let ultima = -Infinity;
  const ritmo = async () => {
    const espera = INTERVALO_MS - (agora() - ultima);
    if (espera > 0) await dormir(espera);
    ultima = agora();
  };
  const chamar = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let i = 0; ; i++) {
      await ritmo();
      try { return await fn(); } catch (e) {
        if (!eLimiteBling(e) || i >= ESPERAS_429_MS.length) throw e;
        await dormir(ESPERAS_429_MS[i]);
      }
    }
  };
  return {
    get: (e: string) => chamar(() => client.get(e)),
    // retry:false no cliente base: quem repete é só esta camada, e só em 429.
    put: (e: string, b: unknown) => chamar(() => client.put(e, b, { retry: false })),
  };
}
