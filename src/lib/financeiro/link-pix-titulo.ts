export interface LinkPixTitulo {
  titulo_id: string; url: string | null; meio: string; status: string; expira_em: string | null;
}

/** Só um link PIX pagável pode substituir o chip Sem instrumento. */
export function linksPixVivosPorTitulo(links: LinkPixTitulo[], agora = Date.now()) {
  const mapa = new Map<string, string>();
  for (const link of links) {
    if (link.meio === "pix_link" && link.status === "aberto" && link.url && link.expira_em
      && new Date(link.expira_em).getTime() > agora && !mapa.has(link.titulo_id)) mapa.set(link.titulo_id, link.url);
  }
  return mapa;
}