import {createClient} from 'npm:@supabase/supabase-js@2';
import {corsHeaders} from 'npm:@supabase/supabase-js@2/cors';
import {z} from 'npm:zod@3';
import {authenticateCronRequest} from '../_shared/cron-auth.ts';
import {sendResendEmail} from '../_shared/resend-send.ts';
import {hojeSP,somarDias,type DiaRadar,type InsightRadar,type MetricaRadar} from '../_shared/radar/metricas.ts';
import {montarReport} from '../_shared/radar/report.ts';
const bodySchema=z.object({kind:z.enum(['daily','recalcular','teste']).default('daily')});
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...corsHeaders,'Content-Type':'application/json'}});
Deno.serve(async req=>{
 if(req.method==='OPTIONS') return new Response('ok',{headers:corsHeaders});
 if(req.method!=='POST') return json({error:'Use POST.'},405);
 try {
  const parsed=bodySchema.safeParse(await req.json()); if(!parsed.success) return json({error:parsed.error.flatten()},400);
  const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),anon=Deno.env.get('SUPABASE_ANON_KEY');
  if(!url||!key||!anon) throw new Error('Configuração do serviço indisponível.');
  const admin=createClient(url,key); let testeEmail:string|null=null; let usuarioId:string|null=null;
  const kind=parsed.data.kind;
  if(kind==='daily') {const failure=authenticateCronRequest(req);if(failure)return json({error:'Não autorizado.'},failure.status);}
  else {
   const token=req.headers.get('Authorization')?.replace(/^Bearer /i,''); if(!token)return json({error:'Entre no sistema.'},401);
   const usuario=createClient(url,anon,{global:{headers:{Authorization:`Bearer ${token}`}}});
   const {data:auth,error:ae}=await usuario.auth.getUser(token);if(ae||!auth.user)return json({error:'Sessão inválida.'},401);
   const {data:leitura,error:le}=await usuario.rpc('fn_bi_pode_ler');if(le)throw le;if(leitura!==true)return json({error:'Acesso restrito à Controladoria.'},403);
   const slug=kind==='recalcular'?'acao.bi_radar.recalcular':'acao.bi_radar.report_teste';
   const {data:permitido,error:pe}=await usuario.rpc('usuario_tem_acao',{p_slug:slug});if(pe)throw pe;if(permitido!==true)return json({error:'Sem permissão para esta ação.'},403);
   testeEmail=auth.user.email??null;usuarioId=auth.user.id;
  }
  const hoje=hojeSP(),ontem=somarDias(hoje,-1);
  if(kind==='recalcular') {
   const {data:canais,error:ce}=await admin.from('bi_canal_dim').select('codigo,fonte,ordem').eq('ativo',true).neq('fonte','nao_implementado').order('ordem');if(ce)throw ce;
   const ordenados=(canais??[]).sort((a,b)=>Number(a.fonte==='consolidado')-Number(b.fonte==='consolidado')||a.ordem-b.ordem);
   if(!ordenados.some(c=>c.codigo==='b2c'&&c.fonte==='consolidado'))throw new Error('Canal consolidado B2C não configurado.');
   for(const canal of ordenados){const {error}=await admin.rpc('fn_bi_venda_dia_calcular',{p_canal:canal.codigo,p_dia:hoje});if(error)throw error;}
   const {error}=await admin.rpc('fn_bi_insight_gerar',{p_canal:'b2c',p_dia:hoje});if(error)throw error;
   return json({ok:true,dia:hoje,canais:ordenados.map(c=>c.codigo)});
  }
  const {data:destinatarios,error:de}=await admin.from('bi_report_destinatario').select('*').eq('ativo',true);if(de)throw de;
  const hora=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
  const alvos=kind==='teste'?(testeEmail?[{id:null,email:testeEmail,nome:'Teste',canal:'b2c',hora}]:[]):(destinatarios??[]).filter(d=>d.hora.slice(0,2)===hora.slice(0,2)&&d.hora.slice(0,5)<=hora);
  if(kind==='teste'&&!testeEmail)throw new Error('Sua conta não possui e-mail.');
  if(!alvos.length)return json({ok:true,enviados:0});
  const {data:apiKey,error:ve}=await admin.rpc('get_vault_secret',{p_name:'RESEND_API_KEY'});if(ve)throw ve;if(!apiKey)throw new Error('Chave de e-mail não configurada no Vault.');
  const {data:publica,error:ue}=await admin.rpc('fn_url_publica');if(ue)throw ue;if(typeof publica!=='string'||!/^https:\/\//.test(publica))throw new Error('Endereço público do Radar indisponível.');
  const resultados:unknown[]=[];
  for(const dest of alvos) {
   let reservado=false;
   try {
    if(dest.id){const {data:reserva,error:re}=await admin.rpc('fn_bi_report_reservar',{p_destinatario:dest.id,p_canal:dest.canal,p_dia:ontem});if(re)throw re;if(!reserva){resultados.push({nome:dest.nome,status:'já enviado ou em envio'});continue;}reservado=true;}
    const [ds,is,ms]=await Promise.all([
     admin.from('bi_venda_dia').select('*').eq('canal',dest.canal).gte('dia',somarDias(ontem,-65)).lte('dia',ontem).order('dia'),
     admin.from('bi_insight').select('*').eq('canal',dest.canal).eq('dia',ontem),
     admin.from('bi_metrica_dim').select('*'),
    ]);for(const r of [ds,is,ms])if(r.error)throw r.error;
    const report=montarReport(ds.data as DiaRadar[],is.data as InsightRadar[],ms.data as MetricaRadar[],ontem,publica.replace(/\/$/,'')+'/controladoria/radar',dest.canal==='b2c'?'B2C':dest.canal);
    const enviado=await sendResendEmail({apiKey,to:dest.email,...report,idempotencyKey:dest.id?`radar:${dest.id}:${dest.canal}:${ontem}`:`radar-teste:${usuarioId}:${crypto.randomUUID()}`});
    if(dest.id){const {error}=await admin.from('bi_report_envio').upsert({destinatario_id:dest.id,canal:dest.canal,dia:ontem,enviado_em:new Date().toISOString(),resend_id:enviado.id,erro:null},{onConflict:'destinatario_id,canal,dia'});if(error)throw error;}
    resultados.push({nome:dest.nome,status:'enviado'});
   } catch(e){const erro=e instanceof Error?e.message:JSON.stringify(e);console.error('Radar report:',erro);
    if(dest.id&&reservado){const {error}=await admin.from('bi_report_envio').upsert({destinatario_id:dest.id,canal:dest.canal,dia:ontem,erro},{onConflict:'destinatario_id,canal,dia'});if(error)throw error;}
    resultados.push({nome:dest.nome,erro});
   } finally {
    if(dest.id&&reservado){const {error}=await admin.from('bi_report_reserva').delete().eq('destinatario_id',dest.id).eq('canal',dest.canal).eq('dia',ontem);if(error)throw error;}
   }
  }
  const falhas=resultados.filter((r:any)=>r.erro);return json({ok:!falhas.length,resultados},falhas.length?502:200);
 }catch(e){const error=e instanceof Error?e.message:JSON.stringify(e);console.error('Radar:',error);return json({error},500);}
});
