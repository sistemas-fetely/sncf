import {describe,it,expect} from 'vitest';
import {montarCurva,resumoCurva,porDia,type PeriodoRadar} from './curvaDia';
const l=(dia:string,periodo:number,v:number):PeriodoRadar=>({canal:'b2c',dia,periodo,pedidos:1,receita_liquida:v,itens:1});
describe('curva do dia',()=>{
 const dados=[l('2026-12-04',0,100),l('2026-12-04',2,50),l('2026-11-27',0,40),l('2026-11-20',0,80),l('2026-11-13',2,40)];
 it('acumula o dia e para na faixa atual',()=>{const c=montarCurva(dados,'2026-12-04','receita_liquida',2);expect(c.map(x=>x.hoje)).toEqual([100,100,150,null,null,null]);});
 it('esperado é a média acumulada das 4 semanas anteriores (sem venda conta zero)',()=>{const c=montarCurva(dados,'2026-12-04','receita_liquida',5);expect(c[0].esperado).toBe(30);expect(c[2].esperado).toBe(40);});
 it('resumo compara com o esperado até a faixa atual',()=>{const r=resumoCurva(montarCurva(dados,'2026-12-04','receita_liquida',2),2);expect(r.hoje).toBe(150);expect(r.variacao).toBeCloseTo(275);});
 it('por dia soma as faixas',()=>{const d=porDia(dados,'2026-12-04','receita_liquida',1);expect(d[0].total).toBe(150);});
});
