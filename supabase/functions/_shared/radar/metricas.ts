export interface DiaRadar {
  canal: string; dia: string; pedidos: number; pedidos_cancelados: number;
  receita_bruta: number; descontos: number; frete_cobrado: number; reembolsos: number;
  receita_liquida: number; itens: number; ticket_medio: number | null; itens_por_pedido: number | null;
  clientes_novos: number; clientes_recorrentes: number; checkouts: number; checkouts_abandonados: number;
  valor_abandonado: number; cmv: number | null; margem_contribuicao: number | null; margem_pct: number | null;
  calculado_em: string;
}
export interface MetricaRadar { codigo: string; nome: string; formato: string; direcao_boa: string; descricao: string }
export interface InsightRadar { id: string; canal: string; dia: string; tipo: string; severidade: string; metrica: string; titulo: string; texto: string; valor: number | null; valor_comparacao: number | null; variacao_pct: number | null }
export const CARDS_RADAR = ['receita_liquida', 'pedidos', 'ticket_medio', 'itens_por_pedido', 'margem_pct'] as const;
export function hojeSP(agora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(agora);
  const p = (tipo: string) => partes.find(x => x.type === tipo)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')}`;
}
export function somarDias(dia: string, n: number) { const d = new Date(dia+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
export function mesAnterior(dia: string) { const d = new Date(dia+'T12:00:00Z'); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()-1); return d.toISOString().slice(0,10); }
export function fimMes(dia: string) { const d = new Date(dia+'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth()+1,0); return d.toISOString().slice(0,10); }
export function periodoRadar(periodo: string, hoje: string, de = '', ate = '') {
  const inicio = hoje.slice(0,7)+'-01';
  if (periodo==='ontem') return {de:somarDias(hoje,-1),ate:somarDias(hoje,-1)};
  if (periodo==='7dias') return {de:somarDias(hoje,-6),ate:hoje};
  if (periodo==='mes') return {de:inicio,ate:hoje};
  if (periodo==='anterior') {const m=mesAnterior(hoje); return {de:m,ate:fimMes(m)};}
  if (periodo==='personalizado' && /^\d{4}-\d{2}-\d{2}$/.test(de) && /^\d{4}-\d{2}-\d{2}$/.test(ate) && de<=ate) return {de,ate};
  return {de:hoje,ate:hoje};
}
export function valorMetrica(d: DiaRadar, codigo: string): number | null {
  if (codigo==='taxa_abandono') return d.checkouts ? d.checkouts_abandonados/d.checkouts : null;
  const v = (d as unknown as Record<string, unknown>)[codigo]; return typeof v==='number' ? v : null;
}
export function mediaMetrica(dias: DiaRadar[], codigo: string) {const vs=dias.map(d=>valorMetrica(d,codigo)).filter((v):v is number=>v!==null); return vs.length ? vs.reduce((a,b)=>a+b,0)/vs.length : null;}
export function variacaoRadar(valor: number | null, anterior: number | null) {return valor!==null && anterior!==null && anterior!==0 ? (valor-anterior)/Math.abs(anterior)*100 : null;}
export function formatarRadar(v: number | null, formato: string) {
  if(v===null || !Number.isFinite(v)) return '—';
  if(formato==='moeda') return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
  if(formato==='percentual') return new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(v);
  return v.toLocaleString('pt-BR',{maximumFractionDigits:formato==='inteiro'?0:2});
}
export function agregarDias(dias: DiaRadar[]): DiaRadar | null {
  if(!dias.length) return null;
  const total = {...dias[0]};
  const somas = ['pedidos','pedidos_cancelados','receita_bruta','descontos','frete_cobrado','reembolsos','receita_liquida','itens','clientes_novos','clientes_recorrentes','checkouts','checkouts_abandonados','valor_abandonado'] as const;
  for(const k of somas) total[k]=dias.reduce((s,d)=>s+d[k],0);
  total.cmv=dias.some(d=>d.cmv===null)?null:dias.reduce((s,d)=>s+(d.cmv??0),0);
  total.margem_contribuicao=dias.some(d=>d.margem_contribuicao===null)?null:dias.reduce((s,d)=>s+(d.margem_contribuicao??0),0);
  total.ticket_medio=total.pedidos?total.receita_liquida/total.pedidos:null;
  total.itens_por_pedido=total.pedidos?total.itens/total.pedidos:null;
  total.margem_pct=total.margem_contribuicao!==null && total.receita_liquida ? total.margem_contribuicao/total.receita_liquida:null;
  return total;
}
export function resumoMes(dias: DiaRadar[], referencia: string) {
  const inicio=referencia.slice(0,7)+'-01', anterior=mesAnterior(referencia);
  const diasCorridos=Number(referencia.slice(8)), diasAnterior=Number(fimMes(anterior).slice(8));
  const corteAnterior=somarDias(anterior,Math.min(diasCorridos,diasAnterior)-1);
  const acumulado=agregarDias(dias.filter(d=>d.dia>=inicio && d.dia<=referencia))?.receita_liquida??0;
  const comparacao=agregarDias(dias.filter(d=>d.dia>=anterior && d.dia<=corteAnterior))?.receita_liquida??0;
  const ritmo=mediaMetrica(dias.filter(d=>d.dia>=somarDias(referencia,-6) && d.dia<=referencia),'receita_liquida')??0;
  const restantes=Number(fimMes(referencia).slice(8))-diasCorridos;
  return {acumulado,comparacao,projecao:acumulado+ritmo*restantes,restantes};
}
export function tendenciasRadar(dias: DiaRadar[], codigo: string, de: string, ate: string) {
  return dias.filter(d=>d.dia>=de && d.dia<=ate).map(d=>({dia:d.dia,mm7:mediaMetrica(dias.filter(x=>x.dia>=somarDias(d.dia,-6)&&x.dia<=d.dia),codigo),mm28:mediaMetrica(dias.filter(x=>x.dia>=somarDias(d.dia,-27)&&x.dia<=d.dia),codigo)}));
}
