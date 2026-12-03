import {useQuery,useMutation} from '@tanstack/react-query';
import {FunctionsHttpError} from '@supabase/supabase-js';
import {supabase} from '@/integrations/supabase/client';
import type {DiaRadar,InsightRadar,MetricaRadar} from './metricas';
export interface SegmentoRadar {dia:string;tipo:string;chave:string;nome:string;pedidos:number;itens:number;receita:number}
async function lerSegmentos(canal:string,de:string,ate:string) {
 const todos:SegmentoRadar[]=[];
 for(let inicio=0;;inicio+=1000){
  const {data,error}=await supabase.from('bi_venda_segmento_dia').select('*').eq('canal',canal).gte('dia',de).lte('dia',ate).order('dia').order('tipo').order('chave').range(inicio,inicio+999);
  if(error)throw error;
  todos.push(...(data??[]));if((data??[]).length<1000)break;
 }
 return {data:todos,error:null};
}
export function useRadar(canal:string,de:string,ate:string,segmentoDe=de) {
 return useQuery({queryKey:['bi-radar',canal,de,ate,segmentoDe],queryFn:async()=>{
  const [dias,insights,metricas,segmentos,canais]=await Promise.all([
   supabase.from('bi_venda_dia').select('*').eq('canal',canal).gte('dia',de).lte('dia',ate).order('dia'),
   supabase.from('bi_insight').select('*').eq('canal',canal).gte('dia',de).lte('dia',ate).order('dia',{ascending:false}),
   supabase.from('bi_metrica_dim').select('*'),
   lerSegmentos(canal,segmentoDe,ate),
   supabase.from('bi_canal_dim').select('*').eq('ativo',true).order('ordem'),
  ]);
  for(const r of [dias,insights,metricas,segmentos,canais])if(r.error)throw r.error;
  return {dias:(dias.data??[]) as DiaRadar[],insights:(insights.data??[]) as InsightRadar[],metricas:(metricas.data??[]) as MetricaRadar[],segmentos:(segmentos.data??[]) as SegmentoRadar[],canais:canais.data??[]};
 }});
}
export function useAcaoRadar() {
 return useMutation({mutationFn:async(kind:'recalcular'|'teste')=>{
  const {data,error}=await supabase.functions.invoke('radar-report-diario',{body:{kind}});
  if(error){if(error instanceof FunctionsHttpError){const texto=await error.context.text();throw new Error(texto);}throw error;}
  if(data?.ok!==true)throw new Error(data?.error??JSON.stringify(data));return data;
 }});
}
