export interface PeriodoRadar {canal:string;dia:string;periodo:number;pedidos:number;receita_liquida:number;itens:number}
export type MetricaCurva='receita_liquida'|'pedidos';
const somar=(d:string,n:number)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
/** Faixa (0..5) em curso no horário de São Paulo. */
export function faixaAtualSP(agora=new Date()){const h=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(agora));return Math.floor(h/4);}
/** Curva acumulada do dia × média acumulada das 4 ocorrências do mesmo dia da semana nos 28 dias anteriores. */
export function montarCurva(linhas:PeriodoRadar[],dia:string,metrica:MetricaCurva,ultimaFaixa:number){
 const valor=(d:string,p:number)=>{const l=linhas.find(x=>x.dia===d&&x.periodo===p);return l?Number(l[metrica]):0;};
 const refs=[7,14,21,28].map(n=>somar(dia,-n));
 let acc=0;const accRefs=refs.map(()=>0);
 return Array.from({length:6},(_,p)=>{acc+=valor(dia,p);refs.forEach((r,i)=>{accRefs[i]+=valor(r,p);});
  const esperado=accRefs.reduce((a,b)=>a+b,0)/refs.length;const hoje=p<=ultimaFaixa?acc:null;
  return {periodo:p,hoje,esperado,faixa:hoje===null?null:[Math.min(hoje,esperado),Math.max(hoje,esperado)] as [number,number]};});
}
export function resumoCurva(curva:ReturnType<typeof montarCurva>,ultimaFaixa:number){const p=curva[Math.min(Math.max(ultimaFaixa,0),5)];const hoje=p.hoje??0;return {hoje,esperado:p.esperado,variacao:p.esperado>0?(hoje/p.esperado-1)*100:null};}
/** Barras empilhadas: uma linha por dia, colunas f0..f5. */
export function porDia(linhas:PeriodoRadar[],ate:string,metrica:MetricaCurva,n=14){
 return Array.from({length:n},(_,i)=>{const dia=somar(ate,i-n+1);const row:Record<string,number|string>={dia,total:0};for(let p=0;p<6;p++){const v=Number(linhas.find(x=>x.dia===dia&&x.periodo===p)?.[metrica]??0);row['f'+p]=v;row.total=Number(row.total)+v;}return row;});
}
