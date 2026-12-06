// Espelho dos anúncios Shopee lidos pelo Bling (SHOPEE-ESPELHO, Flávio 06/12/2026).
// As flags no_ar / sem_vinculo / preco_diferente vêm prontas da vw_shopee_anuncio_espelho; aqui só se recorta.
export type CartaoEspelhoShopee = 'no_ar' | 'sem_vinculo' | 'preco_diferente' | 'sem_anuncio';
export interface AnuncioEspelho { id: number; titulo: string | null; sku: string | null; cod_cadastro: string | null; preco: number | null; preco_esperado: number | null; no_ar: boolean; sem_vinculo: boolean; preco_diferente: boolean }
export const correspondeEspelho = (a: AnuncioEspelho, c: CartaoEspelhoShopee) =>
  c === 'no_ar' ? a.no_ar : c === 'sem_vinculo' ? a.sem_vinculo : c === 'preco_diferente' ? a.preco_diferente && a.no_ar : false;
