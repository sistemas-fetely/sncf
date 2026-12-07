// Regras de cada linha da planilha de criação Shopee (SHOPEE-GERADOR, Flávio 06/12/2026, mapa-shopee-v1).
// Reaproveita as regras do gerador ML (família/agrupamento, variação, fotos, descrição, embalagem) de _shared/ml;
// aqui só o que é da Shopee: categoria pelo grupo, título até 120, opção até 30, preço Clássico (ou exceção da
// loja shopee), estoque do Site SP, Correios "Ligado" e campos fiscais vazios. Bloqueio = motivo legível, nunca valor inventado.
import { identidadeFamilia, nomeSemCor, tamanhoTitulo, type ProdutoTitulo } from '../_shared/ml/titulos.ts';
import { variacoesPorFamilia } from '../_shared/ml/variacoes.ts';
import { selecionarFotos, type Midia } from '../_shared/ml/fotos.ts';
import { descricaoMl } from '../_shared/ml/descricao.ts';
import { embalagem, type Medida } from '../_shared/ml/embalagem.ts';
import { exigirCodigoExterno } from '../_shared/produto-codigo.ts';
import type { Valor } from './modelo.ts';

export const TITULO_MAX = 120, OPCAO_MAX = 30, DESCRICAO_MIN = 10, DESCRICAO_MAX = 5000, IMAGENS_EXTRAS = 8, INTEGRACAO_MAX = 100;
/** Razão máx. entre o SKU mais caro e o mais barato da família antes de a Shopee costumar recusar (só aviso). */
export const RAZAO_PRECO_AVISO = 5;
export const CANAL_PRECO = 'ml_classico';

export interface CategoriaShopee { categoria_id: number; categoria_path: string }
export interface ProdutoShopee extends Omit<ProdutoTitulo, 'categoria_path'> {
  cod_cadastro: string; codigo_externo: string | null;
  cor_shopee?: string | null;
  descricao_produto?: string | null; descricao_tecnica?: string | null; linha: string | null;
  largura_cm: number | null; altura_cm: number | null; profundidade_cm: number | null; peso_g: number | null; medida_ref: Medida | null;
  midias: Midia[]; fotos_produto_exclusivas?: string[];
  categoria: CategoriaShopee | null; preco_classico: number | null; preco_shopee: number | null; estoque: number; pausar?: boolean;
}
export interface LinhaShopee {
  sku: string; cod_cadastro: string; familia: string | null; sku_pai: string; titulo: string; opcao: string | null;
  preco: number | null; preco_origem: 'shopee' | 'ml_classico' | null; estoque: number; fotos: string[]; categoria: CategoriaShopee | null;
  bloqueios: string[]; avisos: string[]; valores: Map<string, Valor>;
}

export function precoShopee(p: Pick<ProdutoShopee, 'preco_shopee' | 'preco_classico'>): { preco: number | null; origem: LinhaShopee['preco_origem'] } {
  if (p.preco_shopee != null && Number(p.preco_shopee) > 0) return { preco: Number(p.preco_shopee), origem: 'shopee' };
  if (p.preco_classico != null && Number(p.preco_classico) > 0) return { preco: Number(p.preco_classico), origem: 'ml_classico' };
  return { preco: null, origem: null };
}

const chaveGrupo = (p: ProdutoShopee) => p.categoria ? JSON.stringify([p.categoria.categoria_id, identidadeFamilia({ ...p, categoria_path: String(p.categoria.categoria_id) })]) : `produto:${p.sku}`;

/** Monta todas as linhas (uma por produto), decidindo família, título e variação sobre o conjunto inteiro. */
export function montarShopee(produtos: ProdutoShopee[], chaves?: Set<string>): LinhaShopee[] {
  const familias = new Map<string, ProdutoShopee[]>();
  for (const p of produtos) { const k = chaveGrupo(p); familias.set(k, [...(familias.get(k) ?? []), p]); }
  const saida: LinhaShopee[] = [];
  for (const [chave, bruto] of familias) {
    const membros = [...bruto].sort((a, b) => a.cod_cadastro.localeCompare(b.cod_cadastro, 'pt-BR'));
    const multi = membros.length > 1, primeiro = membros[0];
    const skuPai = primeiro.cod_cadastro;
    const titulo = (multi ? nomeSemCor({ ...primeiro, categoria_path: '' }) : primeiro.nome_operacional ?? '').trim();
    const variacoes = variacoesPorFamilia(membros.map(p => ({ sku: p.sku, aba: 'Modelo', categoria_path: chave, titulo: chave, cor_nome: p.cor_nome ?? null, estampa: p.estampa ?? null, cor_ajustada: p.cor ?? null })));
    const opcoes = new Map(membros.map(p => [p.sku, p.cor_shopee?.trim() || variacoes.get(p.sku)?.valor?.trim() || null]));
    const fotos = new Map(membros.map(p => [p.sku, selecionarFotos(p).urls]));
    const precos = new Map(membros.map(p => [p.sku, precoShopee(p)]));
    const blFamilia: string[] = [], avFamilia: string[] = [];
    if (multi) {
      const vistas = new Set<string>();
      for (const p of membros) {
        const o = opcoes.get(p.sku) ?? '';
        if (!o) blFamilia.push(`família ${skuPai}: cor vazia na variação ${p.cod_cadastro}`);
        else if (vistas.has(o.toLocaleLowerCase('pt-BR'))) blFamilia.push(`família ${skuPai}: duas variações com a cor "${o}"`);
        vistas.add(o.toLocaleLowerCase('pt-BR'));
      }
      const comFoto = membros.filter(p => fotos.get(p.sku)!.length).length;
      if (comFoto && comFoto < membros.length) blFamilia.push(`família ${skuPai}: imagem por variação incompleta (${comFoto} de ${membros.length} com foto)`);
      const vals = [...precos.values()].map(v => v.preco).filter((v): v is number => v != null);
      if (vals.length > 1 && Math.max(...vals) / Math.min(...vals) > RAZAO_PRECO_AVISO) avFamilia.push(`preço da variação mais cara passa de ${RAZAO_PRECO_AVISO}× a mais barata — a Shopee pode recusar`);
      if (skuPai.length > INTEGRACAO_MAX) blFamilia.push(`família ${skuPai}: número de integração acima de ${INTEGRACAO_MAX} caracteres`);
    }
    for (const p of membros) {
      const bl: string[] = [], av = [...avFamilia];
      const fs = fotos.get(p.sku)!, { preco, origem } = precos.get(p.sku)!;
      const opcao = multi ? opcoes.get(p.sku) ?? null : null;
      const desc = descricaoMl(p).texto;
      const emb = embalagem(p);
      if (!p.categoria) bl.push(`grupo sem categoria Shopee (${p.grupo ?? 'sem grupo'})`);
      if (!titulo) bl.push('título vazio');
      else if (tamanhoTitulo(titulo) > TITULO_MAX) bl.push(`nome com ${tamanhoTitulo(titulo)} caracteres (máx. ${TITULO_MAX})`);
      if (opcao && tamanhoTitulo(opcao) > OPCAO_MAX) bl.push(`cor "${opcao}" com ${tamanhoTitulo(opcao)} caracteres (máx. ${OPCAO_MAX}) — preencha 'Nome Cor - Shopee' na planilha do catálogo`);
      if (tamanhoTitulo(desc) < DESCRICAO_MIN) bl.push(`descrição com menos de ${DESCRICAO_MIN} caracteres`);
      else if (tamanhoTitulo(desc) > DESCRICAO_MAX) bl.push(`descrição com mais de ${DESCRICAO_MAX} caracteres`);
      if (preco == null) bl.push('sem preço (ML Clássico ou preço da loja Shopee)');
      if (!fs.length) bl.push('sem foto da variante');
      if (!emb) bl.push('sem peso/dimensões de embalagem');
      bl.push(...blFamilia);
      if (p.pausar) av.push('pausar depois de importar (fase SNCF)');
      let skuVar: string | null = null;
      try { skuVar = exigirCodigoExterno(p.sku, p.codigo_externo); } catch (e) { bl.push((e as Error).message); }
      const v = new Map<string, Valor>();
      v.set('ps_category', p.categoria?.categoria_id ?? null);
      v.set('ps_product_name', titulo);
      v.set('ps_product_description', desc);
      v.set('ps_sku_parent_short', skuPai);
      if (multi) {
        v.set('et_title_variation_integration_no', skuPai);
        v.set('et_title_variation_1', 'Cor');
        v.set('et_title_option_for_variation_1', opcao);
        v.set('et_title_image_per_variation', fs[0] ?? null);
      }
      v.set('ps_price', preco != null ? Number(preco.toFixed(2)) : null);
      v.set('ps_stock', Math.max(0, Math.trunc(Number(p.estoque) || 0)));
      v.set('ps_sku_short', skuVar);
      v.set('ps_item_cover_image', fs[0] ?? null);
      for (let i = 1; i <= IMAGENS_EXTRAS; i++) v.set(`ps_item_image_${i}`, fs[i] ?? null);
      v.set('ps_weight', emb?.peso ?? null);
      v.set('ps_length', emb?.profundidade ?? null);
      v.set('ps_width', emb?.largura ?? null);
      v.set('ps_height', emb?.altura ?? null);
      v.set('channel_id.90003', 'Ligado');
      if (chaves) for (const k of [...v.keys()]) {
        if (chaves.has(k)) continue;
        if (v.get(k) != null && (k.startsWith('et_title_') || k.startsWith('ps_') && k !== 'ps_sku_parent_short' && !k.startsWith('ps_item_image_'))) bl.push(`o modelo não tem a coluna ${k}`);
        else if (k === 'channel_id.90003') av.push('o modelo não tem a coluna dos Correios (channel_id.90003)');
        v.delete(k);
      }
      saida.push({ sku: p.sku, cod_cadastro: p.cod_cadastro, familia: multi ? skuPai : null, sku_pai: skuPai, titulo, opcao, preco, preco_origem: origem,
        estoque: Number(v.get('ps_stock') ?? 0), fotos: fs, categoria: p.categoria, bloqueios: [...new Set(bl)], avisos: [...new Set(av)], valores: v });
    }
  }
  return saida.sort((a, b) => a.sku_pai.localeCompare(b.sku_pai, 'pt-BR') || a.cod_cadastro.localeCompare(b.cod_cadastro, 'pt-BR'));
}
