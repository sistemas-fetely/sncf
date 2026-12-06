import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { buscarTodos } from '@/lib/supabaseLotes';
import { formatError } from '@/lib/format-error';
import type { SituacaoKit } from '@/lib/acervo/kitsSistemas';
export const CHAVE_KITS_SISTEMAS = ['produto-kits','sistemas'] as const;
export function useKitsSistemas() {
 return useQuery({queryKey:CHAVE_KITS_SISTEMAS,queryFn:async()=>{
  const [dim,shopify,bling,config,origens]=await Promise.all([
   supabase.from('produto_kit_sistema_dim').select('*').eq('ativo',true).order('ordem'),
   buscarTodos(()=>supabase.from('vw_kit_shopify_situacao').select('*'),['kit_variant_id']),
   buscarTodos(()=>supabase.from('vw_kit_bling_situacao').select('*'),['sku']),
   supabase.from('bling_produto_sync_config').select('escrita_habilitada').eq('id',true).single(),
   buscarTodos(()=>supabase.from('shopify_kit_origem').select('variant_id,variante'),['variant_id']),
  ]);
  if(dim.error)throw dim.error;if(config.error)throw config.error;
  return {sistemas:dim.data,linhas:{shopify:shopify.map(k=>({...k,variante:origens.find(o=>o.variant_id===k.kit_variant_id)?.variante??null})) as unknown as SituacaoKit[],bling:bling as unknown as SituacaoKit[]},escritaBling:config.data.escrita_habilitada};
 }});
}
export async function chamarMotorKit(acao:string,skus:string[],campos?:string[]) {
 const {data,error}=await supabase.functions.invoke('bling-produto-sync',{body:{acao,skus,...(campos?{campos}:{})}});
 if(error) {const context=(error as {context?:Response}).context;if(context){const r=await context.clone().json().catch(()=>null);if(r?.erro)throw new Error(r.erro);}throw new Error(formatError(error));}
 if(!data?.ok)throw new Error(data?.erro??'Motor não confirmou a operação.');
 return data as {ok:boolean;resultados:{sku:string;status:string;erro?:string;bloqueios?:string[];de_para?:{campo:string;de:unknown;para:unknown}[];payload?:unknown}[]};
}
