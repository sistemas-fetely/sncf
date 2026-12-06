import { describe,it,expect } from 'vitest';
import { contarSituacoes,recortarKits,camposSelecionados,proporCodigoKit,resumirResultados,type SituacaoKit } from './kitsSistemas';
const kit=(sku:string,falta_criar=false):SituacaoKit=>({sku,nome:sku,preco:10,ativo:true,falta_criar,componentes:[],bloqueios:[],celulas:[]});
describe('gestão por sistema de kits',()=>{
 it('conta faltantes e produtos divergentes sem contar duas vezes as células',()=>{
 const linhas=[kit('novo',true),{...kit('divergente'),celulas:[{campo:'nome' as const,de:'a',para:'b'},{campo:'preco' as const,de:1,para:2}]},kit('ok')];
 expect(contarSituacoes(linhas)).toEqual({faltam:1,divergentes:1}); expect(recortarKits(linhas,'divergencias','DIVER')).toHaveLength(1);
 });
 it('seleciona somente as células do kit indicado',()=>{const k={...kit('a'),celulas:[{campo:'nome' as const,de:'a',para:'b'}]}; expect(camposSelecionados(k,new Set(['a:nome','b:preco']))).toEqual(['nome']);});
 it('propõe códigos exclusivamente a partir dos moldes existentes e preserva cor e tamanho',()=>{
 const existentes=[{sku:'KITMP.AG.BASIC',nome:'Kit Mesa Posta Aura Gold - Basic - 22 Peças'},{sku:'KITMP.FG.BOR.LUXURY',nome:'Kit Mesa Posta Fungi Royale Bordô - Luxury - 68 Peças'},{sku:'KITMP.PI.FETELY.23',nome:'Kit Mesa Posta Piacera - Fetély'}];
 expect(proporCodigoKit('Kit Mesa Posta Aura Gold - Standard - 32 Peças',null,existentes)).toBe('KITMP.AG.STANDARD');
 expect(proporCodigoKit('Kit Mesa Posta Fungi Royale Bordô - Basic',null,existentes)).toBe('KITMP.FG.BOR.BASIC');
 expect(proporCodigoKit('Kit Mesa Posta Piacera - Fetély','30 peças',existentes)).toBe('KITMP.PI.FETELY.30');
 expect(proporCodigoKit('Kit Mesa Posta Coleção desconhecida - Basic',null,existentes)).toBe('');
 });
 it('conta células sem mudança separadamente de produtos',()=>{expect(resumirResultados([{status:'sem_mudanca',sem_mudanca_celulas:3}]).semMudanca).toBe(3);});
 it('sem mudança nunca conta como sucesso',()=>{expect(resumirResultados([{status:'sem_mudanca'},{status:'criado'},{status:'erro'}])).toEqual({criados:1,aplicados:0,semMudanca:1,recusados:0,erros:1});});
});
