// A identidade base preserva o registro e, quando existente, o escopo de destinatários.
// O carimbo deve ser capturado ao enfileirar, nunca recalculado durante a mesma tentativa.
export async function chaveIdempotenciaResend(
  chaveRegistro: string,
  assunto: string,
  tentativa: number | string,
): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(assunto));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
  return `${chaveRegistro}:${hash}:${tentativa}`;
}