type BlingDescarte = { get: (path: string) => Promise<any>; delete: (path: string, opts: { retry: false }) => Promise<any> };

/** Bling only deletes pending NFs. Validate fresh detail and the exact deleted ID. */
export async function descartarRascunho(id: number, bling: BlingDescarte, confirmar: () => Promise<unknown>) {
  const nf = (await bling.get(`/nfe/${id}`))?.data;
  if (!nf || String(nf.id) !== String(id) || Number(nf.tipo) !== 1 || Number(nf.situacao) !== 1 || nf.dataAutorizacao || nf.protocolo || nf.protocoloAutorizacao) {
    throw new Error("Só rascunho não transmitido pode ser descartado; NF autorizada não permite troca.");
  }
  // Official API: DELETE /nfe?idsNotas[]=id; 204 or 200 with idsExcluidos.
  const resposta = await bling.delete(`/nfe?idsNotas[]=${encodeURIComponent(id)}`, { retry: false });
  if (resposta !== null && !resposta?.data?.idsExcluidos?.some((excluido: unknown) => String(excluido) === String(id))) {
    throw new Error(resposta?.data?.alertas?.join(" · ") || "Bling não confirmou a exclusão do rascunho. Nada zerado.");
  }
  await confirmar();
  return { ok: true, descartado: true };
}