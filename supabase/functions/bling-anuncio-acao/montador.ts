// F1 · Montador do corpo do PUT /anuncios/{id} a partir do GET (29/11/2026).
// O PUT do Bling substitui o recurso: o corpo é TODO o GET mapeado para o esquema do PUT
// (OpenAPI Bling v3: produto, integracao, loja, nome, descricao, preco, anuncioLoja, estoques,
// categoria, atributos[{id,valor}], imagens[{url,ordem}], mercadoLivre, variacoes), trocando só o preço.
// `semLugar` lista o que o GET trouxe e o PUT não aceita; `putSemGet` o que o PUT aceita e o GET não trouxe.
export const CHAVES_PUT = ["produto", "integracao", "loja", "nome", "descricao", "preco", "anuncioLoja", "estoques", "categoria", "atributos", "imagens", "mercadoLivre", "variacoes"];
const ATRIB_PUT = ["id", "valor"], IMG_PUT = ["url", "ordem"];

export interface Montagem { corpo: Record<string, unknown>; semLugar: string[]; putSemGet: string[]; avisos: string[] }

function subcampos(lista: unknown, aceitos: string[], prefixo: string, semLugar: Set<string>) {
  if (!Array.isArray(lista)) return lista;
  return lista.map((x: any) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x ?? {})) { if (aceitos.includes(k)) o[k] = v; else semLugar.add(`${prefixo}[].${k}`); }
    return o;
  });
}

export function montarCorpoPut(get: any, ctx: { idLoja: number; tipoIntegracao: string }, novo: { preco?: number; preco_promocional?: number }): Montagem {
  const semLugar = new Set<string>(), avisos: string[] = [];
  const corpo: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(get ?? {})) {
    if (k === "titulo") { corpo.nome = v; continue; } // GET chama de titulo; PUT de nome
    if (k === "atributos") { corpo.atributos = subcampos(v, ATRIB_PUT, "atributos", semLugar); continue; }
    if (k === "imagens") { corpo.imagens = subcampos(v, IMG_PUT, "imagens", semLugar); continue; }
    if (k === "variacoes") {
      corpo.variacoes = Array.isArray(v) ? v.map((x: any) => montarCorpoPut(x, ctx, {}).corpo) : v;
      if (Array.isArray(v)) for (const x of v) for (const s of montarCorpoPut(x, ctx, {}).semLugar) semLugar.add(`variacoes[].${s}`);
      continue;
    }
    if (CHAVES_PUT.includes(k)) corpo[k] = v; else semLugar.add(k);
  }
  if (!corpo.nome && get?.nome) corpo.nome = get.nome;
  corpo.integracao = { tipo: ctx.tipoIntegracao };
  corpo.loja = { id: ctx.idLoja };
  if (!(corpo.produto as any)?.id) avisos.push("GET não trouxe produto.id (obrigatório no PUT).");
  const preco: any = { ...((corpo.preco as any) ?? {}) };
  if (novo.preco != null) preco.valor = novo.preco;
  if (novo.preco_promocional != null) preco.promocional = novo.preco_promocional;
  corpo.preco = preco;
  if (Array.isArray(get?.imagens) && get.imagens.some((i: any) => /[?&](Expires|X-Amz-Expires)=/.test(String(i?.url ?? ""))))
    avisos.push("imagens[].url do GET são links S3 assinados com validade (Expires): reenviar no PUT pode quebrar as fotos quando o link expirar.");
  const putSemGet = CHAVES_PUT.filter((k) => !(k in corpo) && !(k === "nome" && "titulo" in (get ?? {})));
  return { corpo, semLugar: [...semLugar].sort(), putSemGet, avisos };
}
