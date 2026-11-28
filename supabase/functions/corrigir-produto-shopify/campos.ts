// Grade por célula (28/11/2026): ausência de campos mantém o fluxo legado completo;
// lista vazia não autoriza nenhuma escrita; Marca é alias das duas marcas por produto.
export const CAMPOS_SHOPIFY = ['Preço', 'Código de barras', 'SKU do anúncio', 'Peso (g)', 'Marca (fabricante)', 'Marca (metacampo)', 'Marca'] as const;
export function campoPermitido(campo: string, campos?: string[]) {
  return campos === undefined || campos.includes(campo) || (campo.startsWith('Marca (') && campos.includes('Marca'));
}
type Ficha = { preco_varejo: unknown; ean: unknown; peso_g: unknown; marca: unknown };
type Variante = { id: string; sku?: string | null; barcode?: string | null; price?: string; inventoryItem?: { measurement?: { weight?: { unit: string; value: number } | null } }; product: { vendor?: string | null; marca?: { value?: string | null } | null } };
const txt = (v: unknown) => v == null ? '' : String(v).trim();
const semZero = (v: unknown) => txt(v).replace(/\D/g, '').replace(/^0+/, '');
const FATOR_G: Record<string, number> = { GRAMS: 1, KILOGRAMS: 1000, OUNCES: 28.349523125, POUNDS: 453.59237 };
export function planejarCamposShopify(f: Ficha, v: Variante, codigo: string, campos?: string[]) {
  const de_para: { campo: string; shopify: unknown; novo: unknown }[] = [];
  const inputVar: Record<string, unknown> = { id: v.id };
  const inv: Record<string, unknown> = {};
  const produto: { vendor?: string; marca?: string } = {};
  let peso_g: number | undefined;
  const preco = f.preco_varejo == null ? null : Number(f.preco_varejo);
  if (campoPermitido('Preço', campos) && preco !== null && Number.isFinite(preco) && preco > 0 && Math.abs(Number(v.price) - preco) > 0.005) {
    de_para.push({ campo: 'Preço', shopify: v.price, novo: preco.toFixed(2) }); inputVar.price = preco.toFixed(2);
  }
  if (campoPermitido('Código de barras', campos) && txt(f.ean).replace(/\D/g, '') && semZero(v.barcode) !== semZero(f.ean)) {
    de_para.push({ campo: 'Código de barras', shopify: v.barcode ?? null, novo: txt(f.ean) }); inputVar.barcode = txt(f.ean);
  }
  if (campoPermitido('SKU do anúncio', campos) && txt(v.sku).toUpperCase() !== codigo.toUpperCase()) {
    de_para.push({ campo: 'SKU do anúncio', shopify: v.sku ?? null, novo: codigo }); inv.sku = codigo;
  }
  const peso = f.peso_g == null ? null : Number(f.peso_g), w = v.inventoryItem?.measurement?.weight;
  const pesoLoja = w && FATOR_G[w.unit] !== undefined && w.value != null ? Number(w.value) * FATOR_G[w.unit] : null;
  if (campoPermitido('Peso (g)', campos) && peso !== null && peso > 0 && (pesoLoja === null || Math.abs(pesoLoja - peso) > 1)) {
    de_para.push({ campo: 'Peso (g)', shopify: pesoLoja === null ? null : Math.round(pesoLoja * 1000) / 1000, novo: peso });
    inv.measurement = { weight: { unit: 'GRAMS', value: peso } }; peso_g = peso;
  }
  if (Object.keys(inv).length) inputVar.inventoryItem = inv;
  const marca = txt(f.marca);
  if (marca && campoPermitido('Marca (fabricante)', campos) && txt(v.product.vendor) !== marca) {
    de_para.push({ campo: 'Marca (fabricante)', shopify: v.product.vendor ?? null, novo: marca }); produto.vendor = marca;
  }
  if (marca && campoPermitido('Marca (metacampo)', campos) && txt(v.product.marca?.value) !== marca) {
    de_para.push({ campo: 'Marca (metacampo)', shopify: v.product.marca?.value ?? null, novo: marca }); produto.marca = marca;
  }
  return { de_para, inputVar, produto, peso_g, peso_loja: pesoLoja };
}

// Só espelha campos selecionados após confirmação da API, preservando o resto do JSON.
export function mesclarVarianteEspelho(variantes: Record<string, unknown>[], atual: { id: string; price?: string; barcode?: string | null; sku?: string | null }, input: Record<string, unknown>, campos: string[]) {
  const id = atual.id.split('/').pop();
  let encontrada = false;
  const novas = variantes.map(v => {
    if (String(v.id) !== id && v.admin_graphql_api_id !== atual.id) return v;
    encontrada = true;
    const nova = { ...v };
    if (campoPermitido('Preço', campos)) nova.price = input.price ?? atual.price;
    if (campoPermitido('Código de barras', campos)) nova.barcode = input.barcode ?? atual.barcode;
    if (campoPermitido('SKU do anúncio', campos)) nova.sku = (input.inventoryItem as { sku?: string } | undefined)?.sku ?? atual.sku;
    return nova;
  });
  if (!encontrada) throw new Error(`Variante ${id} ausente no espelho Shopify.`);
  return novas;
}