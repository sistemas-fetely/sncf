import {describe,it,expect} from 'vitest';
import {hojeSP,periodoRadar,resumoMes,agregarDias,variacaoRadar,tendenciasRadar,type DiaRadar} from './metricas';
const dia=(dia:string,receita=100,pedidos=2):DiaRadar=>({canal:'b2c',dia,pedidos,pedidos_cancelados:0,receita_bruta:receita,descontos:0,frete_cobrado:0,reembolsos:0,receita_liquida:receita,itens:6,ticket_medio:receita/pedidos,itens_por_pedido:3,clientes_novos:1,clientes_recorrentes:1,checkouts:4,checkouts_abandonados:2,valor_abandonado:100,cmv:20,margem_contribuicao:50,margem_pct:0.5,calculado_em:''});
describe('Radar — regras de período e comparação',()=>{
 it('Hoje respeita São Paulo, não a virada UTC',()=>expect(hojeSP(new Date('2026-12-04T01:00:00Z'))).toBe('2026-12-03'));
 it('7 dias inclui hoje e os seis anteriores',()=>expect(periodoRadar('7dias','2026-12-03')).toEqual({de:'2026-11-27',ate:'2026-12-03'}));
 it('mês anterior fecha em seu último dia real',()=>expect(periodoRadar('anterior','2026-03-31')).toEqual({de:'2026-02-01',ate:'2026-02-28'}));
 it('personalizado preserva as duas datas',()=>expect(periodoRadar('personalizado','2026-12-03','2026-06-01','2026-06-30')).toEqual({de:'2026-06-01',ate:'2026-06-30'}));
 it('ticket agregado é receita por pedidos, não média dos tickets',()=>expect(agregarDias([dia('2026-12-01',100,1),dia('2026-12-02',900,9)])?.ticket_medio).toBe(100));
 it('custo ausente nunca vira zero nem margem completa',()=>expect(agregarDias([{...dia('2026-12-01'),margem_contribuicao:null}])?.margem_pct).toBeNull());
 it('sem comparação não inventa variação',()=>expect(variacaoRadar(100,0)).toBeNull());
 it('projeção usa acumulado + ritmo dos últimos 7 dias × restantes',()=>{const r=resumoMes([dia('2026-11-01',80),dia('2026-12-01',100)],'2026-12-01');expect(r).toEqual({acumulado:100,comparacao:80,projecao:3100,restantes:30});});
 it('compara dias corridos, sem incluir o resto do mês anterior',()=>{expect(resumoMes([dia('2026-11-01',80),dia('2026-11-02',999),dia('2026-12-01',100)],'2026-12-01').comparacao).toBe(80);});
 it('MM7 e MM28 usam janelas diferentes',()=>{const ds=Array.from({length:28},(_,i)=>dia(`2026-11-${String(i+1).padStart(2,'0')}`,i<21?100:200));const r=tendenciasRadar(ds,'receita_liquida','2026-11-28','2026-11-28')[0];expect(r.mm7).toBe(200);expect(r.mm28).toBe(125);});
});
