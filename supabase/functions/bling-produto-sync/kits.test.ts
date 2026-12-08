import { test, expect } from 'bun:test';
import { planejarKit, patchKit, composicaoNormalizada, executarKits, type KitFonte } from './kits.ts';
const piloto={codigo:'KITMP.AG.BASIC',formato:'E',tipo:'P',tipoProducao:'P',unidade:'',tributacao:{origem:0,ncm:''},categoria:{id:12660130},estrutura:{tipoEstoque:'V',lancamentoEstoque:'',componentes:[{produto:{id:10},quantidade:1}]}};
const fonte:KitFonte={sku:'KITMP.TEST.BASIC',nome:'Kit teste',preco:67.9,ativo:true,bling_produto_id:null,componentes:[{sku:'COMP',quantidade:2,bling_id:10}],bloqueios:[]};
test('prévia preserva o formato, estoque virtual, fiscal/unidade e IDs de composição do piloto',()=>{
 const p=planejarKit(fonte,null,piloto);expect(p.bloqueios).toEqual([]);expect(p.payload).toMatchObject({codigo:fonte.sku,nome:fonte.nome,preco:67.9,formato:'E',unidade:'',tributacao:{origem:0,ncm:''},estrutura:{tipoEstoque:'V',componentes:[{produto:{id:10},quantidade:2}]}});expect(p.payload.id).toBeUndefined();
});
test('componente sem ID e preço nulo bloqueiam criação, sem inventar ID/preço',()=>{expect(planejarKit({...fonte,preco:null,componentes:[{sku:'SEM',quantidade:1,bling_id:null}]},null,piloto).bloqueios).toEqual(['Kit sem preço válido.','Componente sem ID no Bling ou quantidade inválida: SEM']);});
test('kit sem código externo próprio é recusado',()=>{expect(()=>planejarKit({...fonte,sku:''},null,piloto)).toThrow('sem codigo_externo');});
test('aplicar só muda células selecionadas e não reenvia campos fiscais',()=>{
 const p=planejarKit(fonte,{...piloto,nome:'antigo',preco:10,situacao:'A'},piloto);expect(patchKit(p,['preco'])).toEqual({preco:67.9});expect(patchKit(p,['ativo'])).toEqual({});expect(()=>patchKit(p,['tributacao'])).toThrow('Selecione');
});
test('composição não diverge pela ordem ou duplicação equivalente',()=>{expect(composicaoNormalizada([{produto:{id:10},quantidade:1},{produto:{id:10},quantidade:1}])).toEqual(composicaoNormalizada([{produto:{id:10},quantidade:2}]));});
test('prévia não escreve no banco nem no Bling; verifica identidade dos componentes',async()=>{
 let gravacoes=0;const consultas:string[]=[];
 const sb={from:(table:string)=>{const q:any={select:()=>q,in:()=>Promise.resolve({data:table==='sncf_produtos'?[{sku:'COMP',codigo_externo:'EXT',cod_cadastro:'001',ativo:true}]:[fonte]}),eq:()=>q,single:()=>Promise.resolve({data:{bling_produto_id:99}}),upsert:()=>{gravacoes++;return Promise.resolve({data:null});}};return q;},rpc:()=>{gravacoes++;return {data:null};}};
 const bl={get:async(p:string)=>{consultas.push(p);if(p==='/produtos/99')return {data:piloto};if(p==='/produtos/10')return {data:{codigo:'EXT'}};return {data:[]};},post:async()=>{gravacoes++;return {};},patch:async()=>{gravacoes++;return {};}};
 const r=await executarKits(sb,bl,'kit_previa',[fonte.sku],undefined,'usuario');expect(gravacoes).toBe(0);expect(r.resultados[0].status).toBe('falta_criar');expect(consultas).toContain('/produtos/10');
});
function ambiente(jaExiste:boolean) {
 let atual:any=jaExiste?{...piloto,id:42,codigo:fonte.sku,nome:'anterior',preco:10,situacao:'A'}:null;
 const chamadas:{tipo:string;payload?:any}[]=[];
 const sb={from:(table:string)=>{const q:any={select:()=>q,in:()=>Promise.resolve({data:table==='sncf_produtos'?[{sku:'COMP',codigo_externo:'EXT',ativo:true}]:[fonte]}),eq:()=>q,single:()=>Promise.resolve({data:{bling_produto_id:99}}),upsert:(payload:any)=>{chamadas.push({tipo:'espelho',payload});return Promise.resolve({data:null});}};return q;},rpc:async(n:string,p:any)=>{chamadas.push({tipo:n,payload:p});return {data:null};}};
 const bl={get:async(p:string)=>{if(p==='/produtos/99')return {data:piloto};if(p==='/produtos/10')return {data:{codigo:'EXT'}};if(p.startsWith('/produtos?'))return {data:atual?[{id:42,codigo:fonte.sku}]:[]};return {data:atual};},post:async(_p:string,payload:any)=>{chamadas.push({tipo:'post',payload});atual={...payload,id:42};return {data:{id:42}};},patch:async(_p:string,payload:any)=>{chamadas.push({tipo:'patch',payload});atual={...atual,...payload};return {};}};
 return {sb,bl,chamadas};
}
test('criação simulada registra ID/evento e confirma a composição antes de sucesso',async()=>{
 const a=ambiente(false);const r=await executarKits(a.sb,a.bl,'kit_criar',[fonte.sku],undefined,'ator');expect(r.resultados[0].status).toBe('criado');expect(a.chamadas.filter(c=>c.tipo==='post')).toHaveLength(1);expect(a.chamadas.find(c=>c.tipo==='fn_kit_bling_registrar')?.payload).toMatchObject({p_id:42,p_tipo:'bling_criado',p_usuario:'ator'});
});
test('kit existente nunca é recriado, sem mudança não é sucesso silencioso',async()=>{
 const a=ambiente(true);const r=await executarKits(a.sb,a.bl,'kit_criar',[fonte.sku],undefined,'ator');expect(r.resultados[0].status).toBe('sem_mudanca');expect(a.chamadas).toEqual([]);
});
test('correção simulada de preço não altera nome nem composição',async()=>{
 const a=ambiente(true);const r=await executarKits(a.sb,a.bl,'kit_corrigir',[fonte.sku],['preco'],'ator');expect(r.resultados[0].status).toBe('aplicado');expect(a.chamadas.find(c=>c.tipo==='patch')?.payload).toEqual({preco:67.9});
});
test('correção simulada de ativo já igual devolve sem_mudanca sem qualquer gravação',async()=>{
 const a=ambiente(true);const r=await executarKits(a.sb,a.bl,'kit_corrigir',[fonte.sku],['ativo'],'ator');expect(r.resultados[0].status).toBe('sem_mudanca');expect(a.chamadas).toEqual([]);
});
