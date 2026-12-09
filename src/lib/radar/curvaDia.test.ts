import {describe,it,expect} from 'vitest';
import {montarCurva,resumoCurva,porDia,diaSemanaSP,semanaComparativa,formatarVariacaoSemana,type PeriodoRadar} from './curvaDia';
import type {DiaRadar} from './metricas';
const l=(dia:string,periodo:number,v:number):PeriodoRadar=>({canal:'b2c',dia,periodo,pedidos:1,receita_liquida:v,itens:1});
describe('curva do dia',()=>{
 const dados=[l('2026-12-04',0,100),l('2026-12-04',2,50),l('2026-11-27',0,40),l('2026-11-20',0,80),l('2026-11-13',2,40)];
 it('acumula o dia e para na faixa atual',()=>{const c=montarCurva(dados,'2026-12-04','receita_liquida',2);expect(c.map(x=>x.hoje)).toEqual([100,100,150,null,null,null]);});
 it('esperado é a média acumulada das 4 semanas anteriores (sem venda conta zero)',()=>{const c=montarCurva(dados,'2026-12-04','receita_liquida',5);expect(c[0].esperado).toBe(30);expect(c[2].esperado).toBe(40);});
 it('resumo compara com o esperado até a faixa atual',()=>{const r=resumoCurva(montarCurva(dados,'2026-12-04','receita_liquida',2),2);expect(r.hoje).toBe(150);expect(r.variacao).toBeCloseTo(275);});
 it('por dia soma as faixas',()=>{const d=porDia(dados,'2026-12-04','receita_liquida',1);expect(d[0].total).toBe(150);});
});
describe('semana × semana anterior',()=>{
 const dia=(data:string,receita_liquida:number,pedidos=1):DiaRadar=>({canal:'b2c',dia:data,pedidos,pedidos_cancelados:0,receita_bruta:0,descontos:0,frete_cobrado:0,reembolsos:0,receita_liquida,itens:0,ticket_medio:null,itens_por_pedido:null,clientes_novos:0,clientes_recorrentes:0,checkouts:0,checkouts_abandonados:0,valor_abandonado:0,cmv:null,margem_contribuicao:null,margem_pct:null,calculado_em:''});
 const dados=[dia('2026-11-30',80,2),dia('2026-12-01',200,3),dia('2026-12-02',999,9),dia('2026-12-07',100,4),dia('2026-12-08',150,5)];
 it('usa os dias civis de São Paulo, de segunda a domingo',()=>{
  expect(['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12','2026-12-13'].map(diaSemanaSP)).toEqual(['seg','ter','qua','qui','sex','sáb','dom']);
 });
 it('deixa futuros sem valor, destaca hoje e compara o total só até o dia decorrido',()=>{
  const r=semanaComparativa(dados,'2026-12-08','receita_liquida','2026-12-08');
  expect(r.linhas.map(l=>l.rotulo)).toEqual(['Seg','Ter','Qua','Qui','Sex','Sáb','Dom']);
  expect(r.linhas.map(l=>l.atual)).toEqual([100,150,null,null,null,null,null]);
  expect(r.linhas[1].hoje).toBe(true);expect(r.linhas[3].anterior).toBeNull();expect(r.incompleta).toBe(true);
  expect(r.totalAtual).toBe(250);expect(r.totalAnterior).toBe(280);
 });
 it('segue a métrica pedidos e soma a semana anterior inteira quando a atual terminou',()=>{
  const r=semanaComparativa(dados,'2026-12-08','pedidos','2026-12-13');
  expect(r.totalAtual).toBe(9);expect(r.totalAnterior).toBe(14);expect(r.incompleta).toBe(false);
 });
 it('formata a variação com sinal e sem decimais, inclusive no total justo',()=>{
  const r=semanaComparativa(dados,'2026-12-08','receita_liquida','2026-12-08');
  expect(formatarVariacaoSemana(325,100)).toBe('+225%');expect(formatarVariacaoSemana(88,100)).toBe('−12%');
  expect(formatarVariacaoSemana(r.totalAtual,r.totalAnterior)).toBe('−11%');
  expect(formatarVariacaoSemana(null,100)).toBe('—');expect(formatarVariacaoSemana(100,0)).toBe('—');expect(formatarVariacaoSemana(100,null)).toBe('—');
 });
});
