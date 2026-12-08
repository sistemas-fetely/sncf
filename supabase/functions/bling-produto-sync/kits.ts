import { resolverProduto, codigosBling } from './resolver.ts';
import { exigirCodigoExterno } from '../_shared/produto-codigo.ts';

export const CAMPOS_KIT = ['nome', 'preco', 'ativo', 'composicao'] as const;
export type CampoKit = typeof CAMPOS_KIT[number];
export type KitFonte = { sku: string; nome: string; preco: number | null; ativo: boolean; bling_produto_id: number | null; componentes: { sku: string; quantidade: number; bling_id: number | null }[]; bloqueios: string[] };
type Detalhe = Record<string, any>;

export function composicaoNormalizada(componentes: { produto?: { id: unknown }; id?: unknown; quantidade: unknown }[]) {
  const soma = new Map<string, number>();
  for (const c of componentes) { const id = String(c.produto?.id ?? c.id); soma.set(id, (soma.get(id) ?? 0) + Number(c.quantidade)); }
  return [...soma].sort(([a], [b]) => a.localeCompare(b)).map(([id, quantidade]) => ({ id, quantidade }));
}
export function planejarKit(f: KitFonte, atual: Detalhe | null, piloto: Detalhe) {
  const bloqueios = [...f.bloqueios];
  if (!f.nome?.trim()) bloqueios.push('Kit sem nome.');
  if (f.preco == null || !Number.isFinite(Number(f.preco)) || Number(f.preco) < 0) bloqueios.push('Kit sem preço válido.');
  if (!f.componentes.length) bloqueios.push('Kit sem componentes.');
  for (const c of f.componentes) if (!c.bling_id || c.quantidade <= 0) bloqueios.push(`Componente sem ID no Bling ou quantidade inválida: ${c.sku}`);
  if (piloto.formato !== 'E' || piloto.estrutura?.tipoEstoque !== 'V') bloqueios.push('O piloto não tem composição e estoque virtual.');
  const estrutura = { tipoEstoque: 'V', lancamentoEstoque: piloto.estrutura?.lancamentoEstoque ?? '', componentes: f.componentes.map(c => ({ produto: { id: Number(c.bling_id) }, quantidade: Number(c.quantidade) })) };
  // Só campos reais do piloto; identidade, estoque total e dados de fornecedor não são copiados.
  const payload: Detalhe = {};
  for (const campo of ['tipo', 'formato', 'tipoProducao', 'unidade', 'tributacao', 'categoria', 'condicao']) if (piloto[campo] !== undefined) payload[campo] = structuredClone(piloto[campo]);
  // Kit nasce no Shopify com este código externo próprio; não é um item convertido de sncf_produtos.
  Object.assign(payload, { codigo: exigirCodigoExterno(f.sku, f.sku), nome: f.nome, preco: Number(f.preco), situacao: f.ativo ? 'A' : 'I', estrutura });
  const difs = CAMPOS_KIT.flatMap(campo => {
    const de = !atual ? null : campo === 'ativo' ? atual.situacao === 'A' : campo === 'composicao' ? composicaoNormalizada(atual.estrutura?.componentes ?? []) : campo === 'preco' ? Number(atual.preco) : atual.nome;
    const para = campo === 'ativo' ? f.ativo : campo === 'composicao' ? composicaoNormalizada(estrutura.componentes) : campo === 'preco' ? Number(f.preco) : f.nome;
    return JSON.stringify(de) === JSON.stringify(para) ? [] : [{ campo, de, para }];
  });
  return { payload, bloqueios: [...new Set(bloqueios)], de_para: difs };
}
export function patchKit(plano: ReturnType<typeof planejarKit>, campos: string[]) {
  if (!campos.length || campos.some(c => !CAMPOS_KIT.includes(c as CampoKit))) throw new Error('Selecione células válidas para aplicar.');
  const nomes: Record<string, string> = { nome: 'nome', preco: 'preco', ativo: 'situacao', composicao: 'estrutura' };
  return Object.fromEntries(plano.de_para.filter(d => campos.includes(d.campo)).map(d => [nomes[d.campo], plano.payload[nomes[d.campo]]]));
}

export async function executarKits(sb: any, bl: { get: (p: string) => Promise<any>; post: (p: string,b: any) => Promise<any>; patch: (p: string,b: any) => Promise<any> }, acao: string, skus: string[], campos: string[] | undefined, usuario: string | null) {
  const check = (r: any) => { if (r.error) throw new Error(r.error.message); return r.data; };
  const fontes: KitFonte[] = check(await sb.from('vw_kit_bling_situacao').select('*').in('sku',skus));
  // Piloto localizado pelo mesmo vínculo efetivo da lista (inclui o cache legado).
  const pilotoFonte = check(await sb.from('vw_kit_bling_situacao').select('bling_produto_id').eq('sku','KITMP.AG.BASIC').single());
  if (!pilotoFonte?.bling_produto_id) throw new Error('Piloto KITMP.AG.BASIC sem ID no Bling.');
  const piloto = (await bl.get(`/produtos/${pilotoFonte.bling_produto_id}`))?.data;
  if (piloto?.codigo !== 'KITMP.AG.BASIC') throw new Error('ID do piloto não confere com o código.');
  const prods = check(await sb.from('sncf_produtos').select('sku,codigo_externo,cod_cadastro,ativo').in('sku',[...new Set(fontes.flatMap(f=>f.componentes.map(c=>c.sku)))]));
  const produtos = new Map<string, any>(prods.map((p: any)=>[p.sku,p]));
  const verificados = new Map<string, string | null>();
  const resultados: any[] = [];
  for (const sku of skus) {
    const f = fontes.find(x=>x.sku===sku);
    if (!f) { resultados.push({sku,status:'erro',erro:'Kit não encontrado.'}); continue; }
    try {
      const resolvido = await resolverProduto([sku],f.bling_produto_id,null,bl.get);
      const atual = resolvido.detalhe;
      const id = resolvido.bling_id;
      if (acao === 'kit_comparar') {
        check(await sb.from('bling_kit_espelho').upsert({kit_sku:sku,bling_produto_id:id ? Number(id) : null,payload:atual,erro:null,lido_em:new Date().toISOString()}));
        resultados.push({sku,status:atual?'comparado':'falta_criar'}); continue;
      }
      const plano = planejarKit(f,atual,piloto);
      for (const c of f.componentes) {
        const chave = `${c.sku}:${c.bling_id}`;
        if (!verificados.has(chave)) {
          const p = produtos.get(c.sku);
          const d = c.bling_id ? (await bl.get(`/produtos/${c.bling_id}`))?.data : null;
          verificados.set(chave,!p?.ativo ? `Componente inativo: ${c.sku}` : !d || !codigosBling(p).includes(String(d.codigo)) ? `ID no Bling não confere: ${c.sku}` : null);
        }
        const erro = verificados.get(chave); if (erro) plano.bloqueios.push(erro);
      }
      if (acao === 'kit_previa') { resultados.push({sku,status:plano.bloqueios.length?'bloqueado':atual?'divergente':'falta_criar',...plano,bling_id:id}); continue; }
      if (plano.bloqueios.length) { resultados.push({sku,status:'recusado',bloqueios:plano.bloqueios}); continue; }
      let destino = id;
      if (acao === 'kit_criar') {
        // Busca exata sempre antes do POST: retentativa após falha local não cria cópia.
        if (atual) { resultados.push({sku,status:'sem_mudanca',erro:'Kit já existe no Bling; compare para atualizar o espelho.'}); continue; }
        destino = String((await bl.post('/produtos',plano.payload))?.data?.id ?? '');
        if (!destino) throw new Error('Bling não devolveu ID do kit criado.');
      } else {
        if (!atual || !id) throw new Error('Kit ainda não cadastrado no Bling.');
        const patch = patchKit(plano,campos ?? []);
        if (!Object.keys(patch).length) { resultados.push({sku,status:'sem_mudanca'}); continue; }
        await bl.patch(`/produtos/${id}`,patch);
      }
      // Registrar vínculo antes da confirmação remota permite recuperar criação sem duplicar POST.
      check(await sb.rpc('fn_kit_bling_registrar',{p_sku:sku,p_id:Number(destino),p_tipo:acao==='kit_criar'?'bling_criado':'bling_corrigido',p_detalhe:{campos:campos ?? CAMPOS_KIT},p_usuario:usuario}));
      const depois = (await bl.get(`/produtos/${destino}`))?.data;
      if (depois?.codigo!==sku) throw new Error('Código do kit não conferiu após a gravação.');
      check(await sb.from('bling_kit_espelho').upsert({kit_sku:sku,bling_produto_id:Number(destino),payload:depois,erro:null,lido_em:new Date().toISOString()}));
      const restantes = planejarKit(f,depois,piloto).de_para.filter(d=>acao==='kit_criar'||campos?.includes(d.campo));
      if (restantes.length) throw new Error('Bling não confirmou as células: '+restantes.map(d=>d.campo).join(', '));
      resultados.push({sku,status:acao==='kit_criar'?'criado':'aplicado'});
    } catch(e) {
      const erro = e instanceof Error ? e.message : String(e);
      if (acao==='kit_comparar') check(await sb.from('bling_kit_espelho').upsert({kit_sku:sku,erro,lido_em:new Date().toISOString()}));
      resultados.push({sku,status:'erro',erro});
    }
  }
  return {ok:true,resultados};
}
