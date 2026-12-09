import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {ResponsiveContainer,ComposedChart,Area,Line,BarChart,Bar,XAxis,YAxis,Tooltip,CartesianGrid,Legend} from 'recharts';
import {Card,CardContent} from '@/components/ui/card';
import {ToggleGroup,ToggleGroupItem} from '@/components/ui/toggle-group';
import {supabase} from '@/integrations/supabase/client';
import {formatError} from '@/lib/format-error';
import {formatarRadar,somarDias,type DiaRadar} from '@/lib/radar/metricas';
import {diaSemanaSP,faixaAtualSP,formatarVariacaoSemana,montarCurva,porDia,resumoCurva,semanaComparativa,variacaoSemana,type MetricaCurva,type PeriodoRadar} from '@/lib/radar/curvaDia';

const CORES=['hsl(var(--chart-2))','hsl(var(--chart-3))','hsl(var(--chart-4))','hsl(var(--chart-1))','hsl(var(--chart-5))','hsl(var(--info))'];
const ouro='hsl(var(--primary))',info='hsl(var(--info))';
const dataCurta=(d:string)=>d.slice(8)+'/'+d.slice(5,7);

function TickDiaSemana({x=0,y=0,payload}:{x?:number;y?:number;payload?:{value:string}}){
 const dia=String(payload?.value??'');
 return <text x={x} y={y} textAnchor="middle" fill="hsl(var(--muted-foreground))"><tspan fontSize={11}>{dataCurta(dia)}</tspan><tspan x={x} dy={13} fontSize={9} opacity={0.75}>{diaSemanaSP(dia)}</tspan></text>;
}
function SemanaAnterior({dias,dia,hoje,metrica}:{dias:DiaRadar[];dia:string;hoje:string;metrica:MetricaCurva}){
 const semana=semanaComparativa(dias,dia,metrica,hoje);
 const moeda=(v:number|null)=>v===null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:0,maximumFractionDigits:0}).format(v);
 const valor=(v:number|null)=>metrica==='pedidos'?formatarRadar(v,'inteiro'):moeda(v);
 const tom=(atual:number|null,anterior:number|null)=>{const v=variacaoSemana(atual,anterior);return v===null||v===0?'':v>0?'text-success':'text-destructive';};
 const celula='px-2 py-1.5 text-right tabular-nums whitespace-nowrap';
 return <div className="w-full shrink-0 xl:w-auto">
  <table className="w-auto text-xs"><thead><tr className="border-b border-border text-muted-foreground"><th className="pb-2 pr-3 text-left font-medium"> </th><th className="px-2 pb-2 text-right font-medium whitespace-nowrap">Sem. anterior</th><th className="px-2 pb-2 text-right font-medium whitespace-nowrap">Essa semana</th><th className="pb-2 pl-2 text-right font-medium">%</th></tr></thead>
  <tbody>{semana.linhas.map(l=><tr key={l.data} className={l.hoje?'font-medium':''}><td className="py-1.5 pr-3 text-left">{l.rotulo}</td><td className={celula}>{valor(l.anterior)}</td><td className={`${celula} ${l.atual===null?'text-muted-foreground':''}`}>{valor(l.atual)}</td><td className={`${celula} ${tom(l.atual,l.anterior)}`}>{formatarVariacaoSemana(l.atual,l.anterior)}</td></tr>)}
  <tr className="border-t border-border font-medium"><td className="pt-2 pr-3 text-left">Total</td><td className="px-2 pt-2 text-right tabular-nums whitespace-nowrap">{valor(semana.totalAnterior)}</td><td className="px-2 pt-2 text-right tabular-nums whitespace-nowrap">{valor(semana.totalAtual)}</td><td className={`px-2 pt-2 text-right tabular-nums whitespace-nowrap ${tom(semana.totalAtual,semana.totalAnterior)}`}>{formatarVariacaoSemana(semana.totalAtual,semana.totalAnterior)}</td></tr></tbody></table>
  {semana.incompleta&&<p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">Total anterior soma somente os dias já decorridos desta semana.</p>}
 </div>;
}

export function CurvaDoDia({dia,hoje,canal,dias}:{dia:string;hoje:string;canal:string;dias:DiaRadar[]}){
 const [visao,setVisao]=useState<'curva'|'dia'>('curva');const [metrica,setMetrica]=useState<MetricaCurva>('receita_liquida');
 const [ocultas,setOcultas]=useState<Set<number>>(new Set());
 const de=somarDias(dia,-28);
 const q=useQuery({queryKey:['bi-venda-periodo',canal,de,dia],queryFn:async()=>{
  const [p,l]=await Promise.all([supabase.from('bi_periodo_dim').select('*').order('ordem'),supabase.from('bi_venda_periodo').select('*').eq('canal',canal).gte('dia',de).lte('dia',dia).order('dia').order('periodo')]);
  if(p.error)throw p.error;if(l.error)throw l.error;
  return {faixas:p.data??[],linhas:(l.data??[]) as PeriodoRadar[]};
 },staleTime:60_000,refetchInterval:dia===hoje?300_000:false});
 const formato=metrica==='pedidos'?'inteiro':'moeda';
 const fmt=(v:number)=>formatarRadar(v,formato);
 const rotulo=(p:number)=>q.data?.faixas.find(f=>f.codigo===p)?.label??String(p);
 const ultima=dia===hoje?faixaAtualSP():5;
 const curva=q.data?montarCurva(q.data.linhas,dia,metrica,ultima).map(c=>({...c,label:rotulo(c.periodo)})):[];
 const resumo=q.data?resumoCurva(curva,ultima):null;
 const barras=q.data?porDia(q.data.linhas,dia,metrica):[];
 const nomeDia=dia===hoje?'Hoje':dataCurta(dia);
 return <section className="space-y-3 border-t border-border pt-6">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-display text-2xl">Curva do dia</h2>
   <div className="flex flex-wrap gap-2">
    <ToggleGroup type="single" size="sm" variant="outline" value={metrica} onValueChange={v=>v&&setMetrica(v as MetricaCurva)}><ToggleGroupItem value="receita_liquida">Receita líquida</ToggleGroupItem><ToggleGroupItem value="pedidos">Pedidos</ToggleGroupItem></ToggleGroup>
    <ToggleGroup type="single" size="sm" variant="outline" value={visao} onValueChange={v=>v&&setVisao(v as 'curva'|'dia')}><ToggleGroupItem value="curva">Curva do dia</ToggleGroupItem><ToggleGroupItem value="dia">Por dia</ToggleGroupItem></ToggleGroup>
   </div></div>
  <Card className="min-w-0 card-shadow"><CardContent className="p-4">
   {q.isPending?<div className="h-72 animate-pulse rounded-md bg-muted"/>:q.error?<p className="text-destructive">{formatError(q.error)}</p>:<div className="flex flex-col gap-6 xl:flex-row"><SemanaAnterior dias={dias} dia={dia} hoje={hoje} metrica={metrica}/><div className="min-w-0 flex-1">{visao==='curva'?<>
    {resumo&&<div className="mb-3 flex justify-end"><span className="rounded-full border border-border bg-muted/40 px-3 py-1 text-xs tabular-nums">{nomeDia} {fmt(resumo.hoje)} · Esperado até agora {fmt(resumo.esperado)}{resumo.variacao!==null&&<span className={resumo.variacao>=0?' text-success':' text-destructive'}> ({resumo.variacao>=0?'+':'−'}{Math.abs(resumo.variacao).toLocaleString('pt-BR',{maximumFractionDigits:1})}%)</span>}</span></div>}
    <div className="h-72 w-full min-w-0"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={curva} margin={{top:10,right:12,bottom:0,left:0}}><CartesianGrid vertical={false} stroke="hsl(var(--border))"/><XAxis dataKey="label" tick={{fontSize:11}} interval={0}/><YAxis width={70} tick={{fontSize:10}} tickFormatter={v=>fmt(Number(v))}/>
     <Tooltip formatter={(v,n)=>n==='faixa'?null:fmt(Number(v))}/>
     <Area dataKey="faixa" stroke="none" fill={ouro} fillOpacity={0.12} legendType="none" connectNulls={false} isAnimationActive={false}/>
     <Line dataKey="esperado" name="Esperado (mesmo dia da semana, 4 sem.)" stroke={info} strokeWidth={2} strokeDasharray="5 4" dot={false}/>
     <Line dataKey="hoje" name={nomeDia} stroke={ouro} strokeWidth={2.5} dot={{r:3}} connectNulls={false}/>
     <Legend/></ComposedChart></ResponsiveContainer></div></>
   :<div className="h-72 w-full min-w-0"><ResponsiveContainer width="100%" height="100%"><BarChart data={barras} margin={{top:10,right:12,bottom:0,left:0}}><CartesianGrid vertical={false} stroke="hsl(var(--border))"/><XAxis dataKey="dia" tick={<TickDiaSemana/>} height={48} tickMargin={4} minTickGap={12}/><YAxis width={70} tick={{fontSize:10}} tickFormatter={v=>fmt(Number(v))}/>
     <Tooltip content={({active,payload,label})=>active&&payload?.length?<div className="rounded-md border border-border bg-popover p-2 text-xs shadow"><div className="mb-1 font-medium">{dataCurta(String(label))}</div>{[0,1,2,3,4,5].map(p=><div key={p} className="flex justify-between gap-4"><span style={{color:CORES[p]}}>{rotulo(p)}</span><span className="tabular-nums">{fmt(Number(payload[0].payload['f'+p]))}</span></div>)}<div className="mt-1 flex justify-between gap-4 border-t border-border pt-1 font-medium"><span>Total</span><span className="tabular-nums">{fmt(Number(payload[0].payload.total))}</span></div></div>:null}/>
     <Legend onClick={e=>{const p=Number(String(e.dataKey).slice(1));setOcultas(s=>{const n=new Set(s);n.has(p)?n.delete(p):n.add(p);return n;});}} wrapperStyle={{cursor:'pointer',fontSize:12}}/>
     {[0,1,2,3,4,5].map(p=><Bar key={p} dataKey={'f'+p} name={rotulo(p)} stackId="d" fill={CORES[p]} hide={ocultas.has(p)}/>)}
    </BarChart></ResponsiveContainer></div>}</div></div>}
  </CardContent></Card></section>;
}
