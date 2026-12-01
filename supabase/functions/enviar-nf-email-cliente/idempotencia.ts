// Estável para a mesma tentativa; assunto ou contador novos identificam um reenvio legítimo.
export async function chaveIdempotenciaNf(filaId: string, assunto: string, tentativa: number): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(assunto));
  const hashCurto = Array.from(new Uint8Array(digest)).slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `nf-email-cliente-${filaId}:${hashCurto}:${tentativa}`;
}