import {Radar as RadarIcon,RefreshCw,Mail,Loader2} from 'lucide-react';
import {useEffect} from 'react';
import {toast} from 'sonner';
import {PageShell} from '@/components/layout/PageShell';
import {PageHeader} from '@/components/layout/PageHeader';
import {Button} from '@/components/ui/button';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {AbaPermitida,ConteudoAba,usePodeVerAba} from '@/components/AbaGate';
import {useAbaUrl} from '@/hooks/useAbaUrl';
import {useNavegacaoMenu} from '@/hooks/useMenuApp';
import {usePermissaoAcao} from '@/hooks/usePermissaoAcao';
import {useAcaoRadar} from '@/lib/radar/useRadar';
import {RadarB2C} from '@/components/radar/RadarB2C';
import {formatError} from '@/lib/format-error';
export default function Radar() {
 const {data:menu}=useNavegacaoMenu();const raiz=menu?.find(n=>n.chave==='controladoria.radar');const b2c=menu?.find(n=>n.chave==='controladoria.radar.b2c');
 const [aba,setAba]=useAbaUrl('b2c');const acesso=usePodeVerAba('tela.bi_radar_b2c');
 const rec=usePermissaoAcao('acao.bi_radar.recalcular'),teste=usePermissaoAcao('acao.bi_radar.report_teste');const acao=useAcaoRadar();
 useEffect(()=>{if(aba!=='b2c'&&acesso.podeVer)setAba('b2c');},[aba,acesso.podeVer,setAba]);
 async function executar(kind:'recalcular'|'teste') {try{await acao.mutateAsync(kind);toast.success(kind==='recalcular'?'Radar de hoje recalculado':'Report de teste enviado para seu e-mail');}catch(e){toast.error(formatError(e));}}
 return <PageShell><PageHeader titulo={raiz?.label??''} icone={RadarIcon} acoes={<div className="grid w-full gap-2 sm:flex sm:flex-wrap">
 {teste.permitido&&<Button variant="outline" disabled={acao.isPending} onClick={()=>executar('teste')}><Mail className="mr-2 h-4 w-4"/>Enviar report de teste para mim</Button>}
 {rec.permitido&&<Button disabled={acao.isPending} onClick={()=>executar('recalcular')}>{acao.isPending?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<RefreshCw className="mr-2 h-4 w-4"/>}Recalcular hoje</Button>}
 </div>}/><Tabs value={acesso.podeVer?'b2c':aba} onValueChange={setAba}><TabsList><AbaPermitida slug="tela.bi_radar_b2c"><TabsTrigger value="b2c">{b2c?.label??''}</TabsTrigger></AbaPermitida></TabsList>
 {!acesso.carregando&&!acesso.podeVer&&<p className="py-6 text-muted-foreground">Você não tem permissão para ver estes dados.</p>}
 <TabsContent value="b2c"><ConteudoAba slug="tela.bi_radar_b2c"><RadarB2C/></ConteudoAba></TabsContent></Tabs></PageShell>;
}
