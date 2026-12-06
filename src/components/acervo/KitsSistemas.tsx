import { useEffect, useMemo, useState } from 'react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { BotaoGuardado } from '@/components/acesso/BotaoGuardado';
import { Card,CardContent } from '@/components/ui/card';
import { Table,TableHeader,TableHead,TableRow,TableBody,TableCell } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tooltip,TooltipContent,TooltipTrigger } from '@/components/ui/tooltip';
import { Alert,AlertDescription } from '@/components/ui/alert';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { usePermissaoAcaoOuSuperAdmin } from '@/hooks/usePermissaoAcao';
import { formatError } from '@/lib/format-error';
import { fmtDataHora } from '@/lib/data';
import { estimarRestanteMs,textoRestante } from '@/lib/acervo/progressoCriacaoBling';
import { CAMPOS_KIT,idKit,bloqueiosKit,contarSituacoes,recortarKits,camposSelecionados,proporCodigoKit,resumirResultados,type SituacaoKit,type CampoKit } from '@/lib/acervo/kitsSistemas';
import type { KitLinha } from '@/lib/acervo/kitsProduto';
import { useKitsSistemas,chamarMotorKit } from './useKitsSistemas';

const ROTULOS:Record<CampoKit,string>={nome:'Nome',preco:'Preço',ativo:'Ativo',composicao:'Composição'};
const EDITAR='acao.produto_kit_editar',EXTERNO='acao.produto_corrigir_externo';
function valor(v:unknown,campo:string) {
 if(v==null)return '—';
 if(campo==='ativo')return v?'Sim':'Não';
 if(campo==='preco')return Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 if(Array.isArray(v))return v.map((c:{sku?:string;id?:string;quantidade:number})=>`${c.sku??c.id} × ${c.quantidade}`).join(' · ');
 return String(v);
}
function Bloqueio({texto}:{texto:string}) {return <Tooltip><TooltipTrigger asChild><Badge variant="outline" className="max-w-full border-destructive text-destructive font-normal"><span className="truncate">{texto}</span></Badge></TooltipTrigger><TooltipContent className="max-w-lg">{texto}</TooltipContent></Tooltip>;}

type Nav={sistema:string;kit_visao:string;kit_busca:string};
export function KitsSistemas({kits,nav,setNav}:{kits:KitLinha[];nav:Nav;setNav:(v:Partial<Nav>)=>void}) {
 const q=useKitsSistemas();
 const [ocupado,setOcupado]=useState(false);
 useEffect(()=>{if(q.data&&nav.sistema&&!q.data.sistemas.some(s=>s.slug===nav.sistema))setNav({sistema:''});},[q.data,nav.sistema,setNav]);
 if(q.error)return <Alert variant="destructive"><AlertDescription>{formatError(q.error)}</AlertDescription></Alert>;
 if(q.isLoading)return <p className="text-sm text-muted-foreground">Carregando sistemas dos kits…</p>;
 const dados=q.data!;
 const selecionado=dados.sistemas.find(s=>s.slug===nav.sistema);
 return <>
 <div className="rounded-lg border bg-card p-3 shadow-sm"><div className="flex flex-wrap gap-2">
 {dados.sistemas.map(s=>{
 const cont=contarSituacoes(dados.linhas[s.slug as keyof typeof dados.linhas]??[]);
 const ativo=s.slug===selecionado?.slug;
 return <button key={s.slug} aria-pressed={ativo} disabled={ocupado} onClick={()=>setNav({sistema:ativo?'':s.slug})} className={`w-52 rounded-md border px-3 py-2 text-left ${ativo?'border-primary ring-1 ring-primary bg-primary/5':'bg-muted/30 hover:border-primary/50'}`}>
 <div className="mb-1 text-sm font-medium">{s.rotulo}</div><div className="grid grid-cols-2 gap-3"><div><div className="text-xl font-medium tabular-nums">{cont.faltam}</div><div className="text-[11px] text-muted-foreground">Faltam criar</div></div><div><div className="text-xl font-medium tabular-nums">{cont.divergentes}</div><div className="text-[11px] text-muted-foreground">Divergentes</div></div></div>
 </button>;})}
 </div></div>
 {selecionado&&<GestaoSistema key={selecionado.slug} sistema={selecionado.slug} rotulo={selecionado.rotulo} linhas={dados.linhas[selecionado.slug as keyof typeof dados.linhas]??[]} kits={kits} escritaBling={dados.escritaBling} aoOcupar={setOcupado} nav={nav} setNav={setNav}/>}
 </>;
}
type Resultado={sku:string;status:string;erro?:string;bloqueios?:string[];sem_mudanca_celulas?:number};
type Previa={linhas:{kit:SituacaoKit;codigo:string;campos:CampoKit[];dePara:{campo:string;de:unknown;para:unknown}[];bloqueios:string[]}[];criar:boolean};
function GestaoSistema({sistema,rotulo,linhas,kits,escritaBling,aoOcupar,nav,setNav}:{sistema:string;rotulo:string;linhas:SituacaoKit[];kits:KitLinha[];escritaBling:boolean;aoOcupar:(v:boolean)=>void;nav:Nav;setNav:(v:Partial<Nav>)=>void}) {
 const qc=useQueryClient();
 const slug=sistema==='shopify'?EDITAR:EXTERNO;
 const {permitido}=usePermissaoAcaoOuSuperAdmin(slug);
 const [selecionados,setSelecionados]=useState<Set<string>>(new Set());
 const [codigos,setCodigos]=useState<Record<string,string>>({});
 const [ocupado,setOcupado]=useState(false);
 const [previa,setPrevia]=useState<Previa|null>(null);
 const [resultados,setResultados]=useState<Resultado[]>([]);
 const [progresso,setProgresso]=useState<{feitos:number;total:number;ms:number}|null>(null);
 const criar=nav.kit_visao==='criar';
 const lista=useMemo(()=>recortarKits(linhas,nav.kit_visao,nav.kit_busca),[linhas,nav]);
 const escolhidos=lista.filter(k=>criar?selecionados.has(idKit(k)):camposSelecionados(k,selecionados).length>0);
 const resumo=resumirResultados(resultados);
 const codigo=(k:SituacaoKit)=>codigos[idKit(k)]??proporCodigoKit(k.nome,k.variante??null,kits);
 const travas=(k:SituacaoKit)=>[...bloqueiosKit(k),...(sistema==='shopify'&&criar&&!codigo(k)?['Código não reconhecido pelo molde; informe o código antes de captar.']:[])];
 const invalidar=()=>qc.invalidateQueries({queryKey:['produto-kits']});
 const acao=useMutation({mutationFn:async(fn:()=>Promise<void>)=>fn(),onSuccess:invalidar});
 const disparar=(fn:()=>Promise<void>)=>acao.mutateAsync(fn).catch(e=>toast.error(formatError(e)));
 useEffect(()=>{aoOcupar(ocupado);return()=>aoOcupar(false);},[ocupado,aoOcupar]);
 useEffect(()=>{if(!ocupado)return;const f=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',f);return()=>window.removeEventListener('beforeunload',f);},[ocupado]);
 const alternar=(chaves:string[],marcar:boolean)=>setSelecionados(atuais=>{const next=new Set(atuais);chaves.forEach(k=>marcar?next.add(k):next.delete(k));return next;});
 const chaves=(k:SituacaoKit)=>criar?[idKit(k)]:k.celulas.map(c=>`${idKit(k)}:${c.campo}`);
 const todos=lista.flatMap(chaves);
 const motivo=ocupado?'Aguarde a ação em andamento.':!permitido?'Sem permissão para esta ação.':!escolhidos.length?'Selecione produtos ou células para continuar.':null;
 async function preparar() {
  setOcupado(true);setResultados([]);setProgresso({feitos:0,total:escolhidos.length,ms:0});const inicio=Date.now();
  try {
   const itens:Previa['linhas']=[];
   for(const k of escolhidos){
    const campos=criar?[...CAMPOS_KIT]:camposSelecionados(k,selecionados);
    if(sistema==='shopify')itens.push({kit:k,codigo:criar?codigo(k):k.sku!,campos,dePara:criar?campos.map(c=>({campo:c,de:null,para:c==='composicao'?k.componentes:c==='preco'?k.preco:c==='ativo'?k.ativo:k.nome})):k.celulas.filter(c=>campos.includes(c.campo)),bloqueios:travas(k)});
    else {const r=await chamarMotorKit('kit_previa',[k.sku!]);const x=r.resultados[0];if(x.status==='erro')throw new Error(`${k.sku}: ${x.erro}`);itens.push({kit:k,codigo:k.sku!,campos,dePara:(x.de_para??[]).filter(c=>campos.includes(c.campo as CampoKit)),bloqueios:x.bloqueios??[]});}
    setProgresso({feitos:itens.length,total:escolhidos.length,ms:Date.now()-inicio});
   }
   setPrevia({linhas:itens,criar});
  }catch(e){toast.error(formatError(e));}finally{setOcupado(false);await invalidar();}
 }
 async function executar() {
  if(!previa)return;
  const congelada=previa;setPrevia(null);setOcupado(true);setResultados([]);const inicio=Date.now();setProgresso({feitos:0,total:congelada.linhas.length,ms:0});
  const retorno:Resultado[]=[];
  try {
   for(const item of congelada.linhas){
    const k=item.kit;
    try{
     if(item.bloqueios.length)retorno.push({sku:item.codigo,status:'recusado',bloqueios:item.bloqueios});
     else if(sistema==='shopify'){
      const {data,error}=await supabase.rpc('fn_kit_salvar',{p_sku:item.codigo,p_nome:k.nome,p_preco:k.preco,p_componentes:k.componentes,p_sku_original:congelada.criar?null:k.sku,p_shopify_product_id:Number(k.product_id),p_shopify_variant_id:Number(k.kit_variant_id),p_ativo:k.ativo,p_campos:item.campos});
      if(error)throw error;if(!(data as {ok?:boolean})?.ok)throw new Error('Captação não confirmada.');
      retorno.push({sku:item.codigo,status:(data as {sem_mudanca?:boolean}).sem_mudanca?'sem_mudanca':congelada.criar?'captado':'aplicado',sem_mudanca_celulas:(data as {sem_mudanca?:boolean}).sem_mudanca?item.campos.length:0});
     }else{const r=await chamarMotorKit(congelada.criar?'kit_criar':'kit_corrigir',[item.codigo],congelada.criar?undefined:item.campos);retorno.push(...r.resultados.map(x=>({...x,sem_mudanca_celulas:x.status==='sem_mudanca'?item.campos.length:0})));}
    }catch(e){retorno.push({sku:item.codigo,status:'erro',erro:formatError(e)});}
    setResultados([...retorno]);setProgresso({feitos:retorno.length,total:congelada.linhas.length,ms:Date.now()-inicio});await invalidar();
   }
   setSelecionados(new Set());
  }finally{setOcupado(false);await invalidar();}
 }
 async function comparar() {
  setOcupado(true);setResultados([]);const existentes=linhas.filter(k=>!k.falta_criar);const inicio=Date.now();setProgresso({feitos:0,total:existentes.length,ms:0});const retorno:Resultado[]=[];
  try{for(let i=0;i<existentes.length;i+=20){const r=await chamarMotorKit('kit_comparar',existentes.slice(i,i+20).map(k=>k.sku!));retorno.push(...r.resultados);setResultados([...retorno]);setProgresso({feitos:retorno.length,total:existentes.length,ms:Date.now()-inicio});await invalidar();}}catch(e){toast.error(formatError(e));}finally{setOcupado(false);await invalidar();}
 }
 return <div className="space-y-3">
 <div className="flex flex-wrap items-center gap-2"><Button variant={criar?'default':'outline'} onClick={()=>{setNav({kit_visao:'criar'});setSelecionados(new Set());}} disabled={ocupado}>Criar</Button><Button variant={!criar?'default':'outline'} onClick={()=>{setNav({kit_visao:'divergencias'});setSelecionados(new Set());}} disabled={ocupado}>Divergências</Button><Input value={nav.kit_busca} onChange={e=>setNav({kit_busca:e.target.value})} placeholder="Buscar código ou nome" className="w-64"/>
 {sistema==='bling'&&<BotaoGuardado slug={EXTERNO} rotuloAcao="Comparar com o Bling" variant="outline" disabled={ocupado} onClick={()=>disparar(comparar)}>Comparar com o Bling</BotaoGuardado>}
 </div>
 {sistema==='shopify'&&<p className="text-sm text-muted-foreground">Shopify é a origem. Captar e aplicar trazem seus dados para o SNCF; não alteram o Shopify.</p>}
 {sistema==='bling'&&!escritaBling&&<Alert><AlertDescription>A escrita no Bling está desligada. Leitura e prévia continuam disponíveis.</AlertDescription></Alert>}
 <div className="flex flex-wrap items-center gap-2"><BotaoGuardado slug={slug} rotuloAcao={criar?'Prévia de criação':'Prévia das células'} disabled={ocupado||!escolhidos.length} onClick={()=>disparar(preparar)}>{criar?'Prévia de criação':'Prévia das células'} ({escolhidos.length})</BotaoGuardado><span className="text-sm text-muted-foreground">{selecionados.size} selecionado(s){motivo?` · ${motivo}`:''}</span></div>
 {progresso&&<div className="rounded-lg border bg-card p-3 text-sm space-y-2"><div>{ocupado?'Processando':'Resultado'} no {rotulo}… {progresso.feitos} de {progresso.total} · lote {progresso.feitos} de {progresso.total} {ocupado&&<> · faltam {textoRestante(estimarRestanteMs(progresso.ms,progresso.feitos,progresso.total))}</>}</div><Progress value={progresso.total?progresso.feitos/progresso.total*100:0}/><div>✓ {resumo.criados} criados/captados · {resumo.aplicados} aplicados · {resumo.recusados} recusados · ✗ {resumo.erros} erros</div>{resumo.semMudanca>0&&<p>{resumo.semMudanca} células sem mudança no {rotulo} (valor de destino já era o que seria enviado).</p>}{!ocupado&&<Button variant="ghost" size="sm" onClick={()=>{setResultados([]);setProgresso(null);}}>Fechar resultado</Button>}{resultados.filter(r=>r.erro||r.bloqueios?.length).map((r,i)=><div key={i} className="text-destructive">{r.sku}: {r.erro??r.bloqueios?.join('; ')}</div>)}</div>}
 <Card><CardContent className="p-0"><Table><TableHeader><TableRow className="bg-muted"><TableHead className="w-10"><Checkbox aria-label="Selecionar todos do filtro" checked={todos.length>0&&todos.every(k=>selecionados.has(k))} onCheckedChange={v=>alternar(todos,!!v)} disabled={ocupado}/></TableHead><TableHead>Código / Produto</TableHead>
 {criar?<><TableHead>Preço</TableHead><TableHead>Bloqueios</TableHead></>:CAMPOS_KIT.map(c=><TableHead key={c}><div className="flex items-center gap-2"><Checkbox aria-label={`Selecionar coluna ${ROTULOS[c]}`} checked={lista.some(k=>k.celulas.some(x=>x.campo===c))&&lista.filter(k=>k.celulas.some(x=>x.campo===c)).every(k=>selecionados.has(`${idKit(k)}:${c}`))} onCheckedChange={v=>alternar(lista.flatMap(k=>k.celulas.filter(x=>x.campo===c).map(()=>`${idKit(k)}:${c}`)),!!v)} disabled={ocupado}/>{ROTULOS[c]}</div></TableHead>)}
 </TableRow></TableHeader><TableBody>{lista.map(k=><TableRow key={idKit(k)} data-foco-id={idKit(k)}><TableCell><Checkbox aria-label={`Selecionar produto ${idKit(k)}`} checked={chaves(k).every(c=>selecionados.has(c))} onCheckedChange={v=>alternar(chaves(k),!!v)} disabled={ocupado}/></TableCell><TableCell className="max-w-64"><div className="font-mono text-sm">{sistema==='shopify'&&criar?<Input aria-label={`Código do kit ${idKit(k)}`} value={codigo(k)} onChange={e=>setCodigos(a=>({...a,[idKit(k)]:e.target.value.toUpperCase().replace(/\s/g,'')}))} disabled={ocupado}/>:k.sku}</div><div className="text-sm">{k.nome}</div>{k.lido_em&&<div className="text-xs text-muted-foreground">Lido em {fmtDataHora(k.lido_em)}</div>}{k.erro&&<Bloqueio texto={k.erro}/>}</TableCell>
 {criar?<><TableCell>{valor(k.preco,'preco')}</TableCell><TableCell className="max-w-80"><div className="flex flex-wrap gap-1">{travas(k).map(b=><Bloqueio key={b} texto={b}/>)}</div></TableCell></>:CAMPOS_KIT.map(c=>{const d=k.celulas.find(x=>x.campo===c);return <TableCell key={c} className="max-w-64 align-top">{d?<div className="space-y-1"><Checkbox aria-label={`Selecionar ${ROTULOS[c]} de ${k.sku}`} checked={selecionados.has(`${idKit(k)}:${c}`)} onCheckedChange={v=>alternar([`${idKit(k)}:${c}`],!!v)} disabled={ocupado}/><div className="text-sm break-words text-muted-foreground">{valor(d.de,c)}</div><div className="text-sm break-words">→ {valor(d.para,c)}</div></div>:'—'}</TableCell>;})}
 </TableRow>)}{!lista.length&&<TableRow><TableCell colSpan={criar?4:6} className="py-8 text-center text-muted-foreground">Nenhum kit nesta visão.</TableCell></TableRow>}</TableBody></Table></CardContent></Card>
 <Dialog open={!!previa} onOpenChange={o=>!o&&setPrevia(null)}><DialogContent className="sm:max-w-4xl max-h-[85vh] overflow-y-auto"><div className="space-y-1.5"><DialogTitle>Prévia · {rotulo}</DialogTitle><DialogDescription>{sistema==='shopify'?'Dados do Shopify → SNCF':'Dados do SNCF → Bling'}. Confira antes de confirmar.</DialogDescription></div>{previa?.linhas.map(item=><div key={idKit(item.kit)} className="rounded-md border p-3 text-sm space-y-2"><div className="font-medium">{item.codigo} · {item.kit.nome}</div>{item.dePara.map(d=><div key={d.campo}><span className="font-medium">{ROTULOS[d.campo as CampoKit]}: </span>{valor(d.de,d.campo)} → {valor(d.para,d.campo)}</div>)}{item.bloqueios.map(b=><Bloqueio key={b} texto={b}/>)}</div>)}
 <div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setPrevia(null)}>Cancelar</Button><BotaoGuardado slug={slug} rotuloAcao={criar?(sistema==='shopify'?'Captar kits':'Criar kits no Bling'):`Aplicar ${rotulo}`} disabled={ocupado||(sistema==='bling'&&!escritaBling)||!previa?.linhas.some(i=>!i.bloqueios.length)} onClick={()=>disparar(executar)}>{criar?(sistema==='shopify'?'Captar':'Criar no Bling'):'Aplicar'} ({previa?.linhas.filter(i=>!i.bloqueios.length).length??0})</BotaoGuardado></div>
 {(sistema==='bling'&&!escritaBling)&&<p className="text-sm text-muted-foreground">Escrita no Bling desligada.</p>}{previa&&!previa.linhas.some(i=>!i.bloqueios.length)&&<p className="text-sm text-destructive">Todos os kits estão bloqueados; confira os motivos acima.</p>}
 </DialogContent></Dialog>
 </div>;
}
