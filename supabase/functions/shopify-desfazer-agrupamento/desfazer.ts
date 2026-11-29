// Núcleo do "Desfazer agrupamento" — sem Supabase nem fetch, para testar com mock da API Shopify.
// Ordem: (a) cria/reaproveita 1 produto solto por SKU → (b) só com TODOS ok arquiva o pai (nunca deleta).
// Idempotente: antes de criar, procura ao vivo um produto (≠ pai, não arquivado) com o mesmo SKU.
// deno-lint-ignore-file no-explicit-any
export type Gql = (query: string, variables?: unknown) => Promise<{ status: number; data: any; errors: any[] | null; body?: any }>;
export type ModoSoltos = "rascunho" | "ativo";
export interface Membro { sku: string; sku_shopify: string; titulo: string; fotos_sncf: string[] }
export interface Solto { sku: string; sku_shopify: string; product_id: string; variant_id: string; inventory_item_id: string; status: string; reaproveitado: boolean; produto?: any }

export const Q_PAI = `query($id: ID!) { product(id: $id) {
  id title status productType vendor templateSuffix tags
  collections(first: 50) { nodes { id } }
  resourcePublications(first: 50) { nodes { publication { id } isPublished } }
  variants(first: 250) { nodes { id sku barcode price inventoryPolicy
    inventoryItem { id tracked measurement { weight { unit value } } }
    media(first: 10) { nodes { ... on MediaImage { image { url } } } } } } } }`;
export const Q_SKU = `query($q: String!) { productVariants(first: 20, query: $q) {
  nodes { id sku inventoryItem { id } product { id status } } } }`;
export const M_SET = `mutation($input: ProductSetInput!) { productSet(synchronous: true, input: $input) {
  product { id title handle status vendor productType templateSuffix tags
    variants(first: 1) { nodes { id sku barcode price inventoryItem { id } } } }
  userErrors { field message code } } }`;
export const M_PUBLICAR = `mutation($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { field message } } }`;
export const M_ARQUIVAR = `mutation($input: ProductInput!) { productUpdate(input: $input) { product { id status } userErrors { field message } } }`;

const curto = (x: unknown) => JSON.stringify(x).slice(0, 400);
const falhou = (r: any, ue: any[] = []) => r.status !== 200 || !!r.errors?.length || ue.length > 0;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export async function lerPai(gql: Gql, id: string) {
  const r = await gql(Q_PAI, { id });
  if (falhou(r) || !r.data?.product) throw new Error(`leitura do produto-pai ${id} falhou: ${curto(r.errors ?? r.body)}`);
  return r.data.product;
}

/** Monta o productSet do solto a partir do pai + cadastro SNCF. */
export function inputSolto(pai: any, variante: any, m: Membro, status: "DRAFT" | "ACTIVE", locais: string[]) {
  const fotosVar = (variante.media?.nodes ?? []).map((n: any) => n?.image?.url).filter(Boolean);
  const fotos = (fotosVar.length ? fotosVar : m.fotos_sncf).slice(0, 10);
  const peso = variante.inventoryItem?.measurement?.weight;
  const v: Record<string, unknown> = {
    optionValues: [{ optionName: "Title", name: "Default Title" }],
    sku: variante.sku ?? m.sku_shopify, price: variante.price, inventoryPolicy: variante.inventoryPolicy ?? "DENY",
    inventoryItem: { tracked: variante.inventoryItem?.tracked ?? true, ...(peso?.value ? { measurement: { weight: { unit: peso.unit, value: peso.value } } } : {}) },
    inventoryQuantities: locais.map((loc) => ({ locationId: `gid://shopify/Location/${loc}`, name: "available", quantity: 0 })),
  };
  if (variante.barcode) v.barcode = variante.barcode;
  const input: Record<string, unknown> = {
    title: m.titulo, status, productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }], variants: [v],
    tags: pai.tags ?? [], collections: (pai.collections?.nodes ?? []).map((c: any) => c.id),
  };
  if (pai.vendor) input.vendor = pai.vendor;
  if (pai.productType) input.productType = pai.productType;
  if (pai.templateSuffix) input.templateSuffix = pai.templateSuffix;
  if (fotos.length) input.files = fotos.map((url: string) => ({ originalSource: url, contentType: "IMAGE" }));
  return input;
}

export interface Resultado { ok: boolean; etapa: string; soltos: Solto[]; faltam: string[]; pai_arquivado: boolean; erro?: string }

export async function executarDesfazer(gql: Gql, a: { pai_id: string; membros: Membro[]; modo: ModoSoltos; locais: string[] }): Promise<Resultado> {
  const pai = await lerPai(gql, a.pai_id);
  const paiAtivo = pai.status === "ACTIVE";
  const status = paiAtivo && a.modo === "ativo" ? "ACTIVE" : "DRAFT";
  const pubs = (pai.resourcePublications?.nodes ?? []).filter((n: any) => n.isPublished).map((n: any) => ({ publicationId: n.publication.id }));
  const variantes: any[] = pai.variants?.nodes ?? [];
  const soltos: Solto[] = [];
  for (let i = 0; i < a.membros.length; i++) {
    const m = a.membros[i];
    const faltam = () => a.membros.slice(i).map((x) => x.sku);
    const variante = variantes.find((v) => String(v.sku ?? "").toUpperCase() === m.sku_shopify.toUpperCase());
    // procura solto já criado (retomada)
    const q = await gql(Q_SKU, { q: `sku:"${esc(m.sku_shopify)}"` });
    if (falhou(q)) return { ok: false, etapa: "buscar_solto", soltos, faltam: faltam(), pai_arquivado: false, erro: `busca de ${m.sku} falhou: ${curto(q.errors ?? q.body)}` };
    const existente = (q.data?.productVariants?.nodes ?? []).find((n: any) =>
      String(n.sku ?? "").toUpperCase() === m.sku_shopify.toUpperCase() && n.product?.id !== pai.id && n.product?.status !== "ARCHIVED");
    if (existente) {
      soltos.push({ sku: m.sku, sku_shopify: m.sku_shopify, product_id: existente.product.id, variant_id: existente.id, inventory_item_id: existente.inventoryItem?.id, status: existente.product.status, reaproveitado: true });
      continue;
    }
    if (!variante) return { ok: false, etapa: "criar_solto", soltos, faltam: faltam(), pai_arquivado: false, erro: `SKU ${m.sku} não está mais no produto-pai e não tem solto — nada a copiar.` };
    const r = await gql(M_SET, { input: inputSolto(pai, variante, m, status, a.locais) });
    const ue = r.data?.productSet?.userErrors ?? [];
    const p = r.data?.productSet?.product;
    if (falhou(r, ue) || !p) return { ok: false, etapa: "criar_solto", soltos, faltam: faltam(), pai_arquivado: false, erro: `Shopify recusou o solto de ${m.sku}: ${curto(r.errors ?? ue)}` };
    const v = p.variants?.nodes?.[0];
    if (status === "ACTIVE" && pubs.length) {
      const pr = await gql(M_PUBLICAR, { id: p.id, input: pubs });
      const pue = pr.data?.publishablePublish?.userErrors ?? [];
      if (falhou(pr, pue)) return { ok: false, etapa: "publicar_solto", soltos: [...soltos, { sku: m.sku, sku_shopify: m.sku_shopify, product_id: p.id, variant_id: v?.id, inventory_item_id: v?.inventoryItem?.id, status: p.status, reaproveitado: false, produto: p }], faltam: faltam().slice(1), pai_arquivado: false, erro: `canais de ${m.sku} não publicados: ${curto(pr.errors ?? pue)}` };
    }
    soltos.push({ sku: m.sku, sku_shopify: m.sku_shopify, product_id: p.id, variant_id: v?.id, inventory_item_id: v?.inventoryItem?.id, status: p.status, reaproveitado: false, produto: p });
  }
  if (pai.status !== "ARCHIVED") {
    const r = await gql(M_ARQUIVAR, { input: { id: pai.id, status: "ARCHIVED" } });
    const ue = r.data?.productUpdate?.userErrors ?? [];
    if (falhou(r, ue)) return { ok: false, etapa: "arquivar_pai", soltos, faltam: [], pai_arquivado: false, erro: `soltos criados, mas o pai não foi arquivado: ${curto(r.errors ?? ue)}` };
  }
  return { ok: true, etapa: "concluido", soltos, faltam: [], pai_arquivado: true };
}
