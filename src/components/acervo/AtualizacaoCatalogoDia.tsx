import { MultiSelectFilter } from "@/components/shared/MultiSelectFilter";
import { lerFiltroProduto } from "@/lib/produto/filtrosMultiplos";
import { escreverLista } from "@/lib/navegacao/codecUrl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { toast } from "sonner";
import { RefreshCw, Loader2, Download, Check, X, ChevronDown, ChevronRight, ChevronLeft, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { BotaoGuardado } from "@/components/acesso/BotaoGuardado";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { formatError } from "@/lib/format-error";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { fmtDataHora } from "@/lib/data";
import { useEstadoTela } from "@/lib/navegacao/useEstadoTela";
import { useCatalogoLeitura } from "@/hooks/useCatalogoLeitura";
import { useAlertasNfCatalogo } from '@/hooks/useAlertasNfCatalogo';
import { colunasComAlertasNf, contarOpcoesComAlertasNf, filtrarAlertasNf, integrarAlertasNf, type AlertaNfCatalogo } from '@/lib/acervo/alertasNfCatalogo';
import { FiltroMultiSelect } from "@/components/financeiro/FiltroMultiSelect";
import { filtrarCelulas, celulaSelecionavel, resumoSelecao, naturezaCelula, listaFiltro, juntarFiltro, type InfoProdutoCatalogo, type DimensaoCatalogo, agruparCatalogo, completarNomesCatalogo, valorSistemaVazio, planoCatalogo, totaisPorBloco, type CelulaCatalogo, type EscolhasCatalogo, type PlanoCatalogo } from "@/lib/acervo/revisaoCatalogo";
import { legivel, posicaoBloco } from "@/lib/acervo/blocosFicha";
import { detectarColecoesNovas, colecaoNaoCadastrada } from '@/lib/acervo/colecoesCatalogo';
import { ColecoesNovasCatalogo } from './ColecoesNovasCatalogo';
import { ProdutosNovosCatalogo } from './ProdutosNovosCatalogo';
import { estadoLeituraCatalogo } from '@/lib/acervo/estadoLeituraCatalogo';
import { agruparMensagens, ErroCatalogo, deveAtualizarLeitura } from '@/lib/acervo/mensagensCatalogo';
import { executarLotesCatalogo, FalhaLoteCatalogo, motivosAgrupados, resultadoVazio, type ProgressoAplicacao, type ResultadoAplicacao, type RespostaLote } from '@/lib/acervo/aplicacaoCatalogo';

const texto = (v: unknown) => v == null ? '—' : v === 'true' || v === true ? 'Sim' : v === 'false' || v === false ? 'Não' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const TAMANHO_PAGINA = 25;
const LIMITE_TEXTO_CELULA = 80;
const resumoTexto = (t: string) => { const u = t.replace(/\s+/g, ' ').trim(); return u.length > LIMITE_TEXTO_CELULA ? `${u.slice(0, LIMITE_TEXTO_CELULA).trimEnd()}…` : u; };
type Previa = { acao: 'aplicar' | 'descartar'; plano: PlanoCatalogo; celulas: CelulaCatalogo[]; leituraId?: string };

export function AtualizacaoCatalogoDia({ seletor }: { seletor?: ReactNode }) {
  const qc = useQueryClient();
  const alertasNf = useAlertasNfCatalogo();
  const confirmarNf = useMutation({ mutationFn: async (a: AlertaNfCatalogo) => {
    const r = await supabase.rpc('fn_ncm_nf_confirmar_planilha', { p_sku: a.sku, p_nf_numero: a.nf_numero });
    if (r.error) throw r.error;
    const resposta = r.data as { ok?: boolean; erro?: string } | null;
    if (!resposta?.ok) throw new Error(resposta?.erro ?? 'Confirmação não registrada.');
  }, onSuccess: async () => { await qc.invalidateQueries(); toast.success('Planilha confirmada.'); }, onError: e => toast.error(formatError(e)) });
  const [filtro, setFiltro] = useEstadoTela({ bloco: 'todos', dono: 'todos', natureza: 'todos', fase: 'todos', colecoes: '', linhas: '', campo: 'todos', tipo: 'todos', busca: '', pagina: 1 }, { prefixo: 'catalogo', replaceKeys: ['busca'] });
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [escolhas, setEscolhas] = useState<EscolhasCatalogo>({});
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [progresso, setProgresso] = useState<ProgressoAplicacao | null>(null);
  const [resultado, setResultado] = useState<ResultadoAplicacao | null>(null);
  const [pausa, setPausa] = useState<string | null>(null);
  const emExecucao = useRef(false);
  const modalEmExecucao = useRef(false);
  const responderPausa = useRef<((acao: 'tentar' | 'parar') => void) | null>(null);
  const [semCadastroAberto, setSemCadastroAberto] = useState(false);
  const [errosAberto, setErrosAberto] = useState(false);
  const [inicioLeitura, setInicioLeitura] = useState<string | null>(null);
  const { ultima, referencia, lista } = useCatalogoLeitura(!!inicioLeitura);
  const estadoLeitura = estadoLeituraCatalogo(ultima.data, referencia.data);
  const lendoPlanilha = !!inicioLeitura || estadoLeitura.lendo;
  const autoDimensoes = useQuery({ queryKey: ['catalogo-dimensoes-automaticas', referencia.data?.id], enabled: !!referencia.data?.id, queryFn: async () => {
    const r = await supabase.from('audit_log').select('id', { count: 'exact', head: true }).eq('acao', 'catalogo_dimensao_automatica').eq('justificativa', `Leitura ${referencia.data?.id}`);
    if (r.error) throw r.error;
    return r.count ?? 0;
  } });
  const colecoes = useQuery({ queryKey: ['catalogo-colecoes-dim'], queryFn: async () => {
    const out = [];
    for (let de = 0; ; de += 1000) {
      const r = await supabase.from('produto_colecao_dim').select('codigo,rotulo,variantes,ativo').eq('ativo', true).order('codigo').range(de, de + 999);
      if (r.error) throw r.error;
      out.push(...(r.data ?? []));
      if ((r.data?.length ?? 0) < 1000) break;
    }
    return out;
  } });
  const fases = useQuery({ queryKey: ['produto-fase-dim'], queryFn: async () => {
    const r = await supabase.from('produto_fase_dim').select('slug,nome,ordem').order('ordem');
    if (r.error) throw r.error;
    return r.data ?? [];
  } });
  const matriz = useQuery({ queryKey: ['catalogo-planilha-rotulos'], queryFn: async () => {
    const [r, l] = await Promise.all([
      supabase.from('produto_ficha_nascimento').select('campo,rotulo,ordem,bloco').eq('importavel_planilha', true).order('ordem'),
      // Lojas do produto: colunas loja_* vêm de loja_dim (bloco "lojas", dono Produto).
      supabase.from('loja_dim').select('slug_planilha,nome,ordem').eq('ativo', true).order('ordem'),
    ]);
    if (r.error) throw r.error;
    if (l.error) throw l.error;
    return [...(r.data ?? []), ...(l.data ?? []).map(x => ({ campo: x.slug_planilha, rotulo: x.nome, ordem: x.ordem, bloco: 'lojas' }))].sort((a, b) => posicaoBloco(a.bloco) - posicaoBloco(b.bloco) || a.bloco.localeCompare(b.bloco) || a.ordem - b.ordem);
  } });
  const nomes = useQuery({ queryKey: ['catalogo-planilha-nomes', referencia.data?.id, alertasNf.data?.map(a => a.cod_cadastro)], enabled: (lista.isSuccess || referencia.isSuccess && !referencia.data) && alertasNf.isSuccess, queryFn: async () => {
    const codigos = [...new Set([...(lista.data ?? []).filter(m => m.tipo !== 'sem_cadastro').map(m => m.cod_cadastro), ...(alertasNf.data ?? []).map(a => a.cod_cadastro)])];
    const out: Record<string, string> = {};
    const info: Record<string, InfoProdutoCatalogo> = {};
    for (let de = 0; de < codigos.length; de += 200) {
      const r = await supabase.from('sncf_produtos').select('cod_cadastro,nome_comercial,colecao,linha,fase').in('cod_cadastro', codigos.slice(de, de + 200));
      if (r.error) throw r.error;
      for (const p of r.data ?? []) if (p.cod_cadastro) { out[p.cod_cadastro] = p.nome_comercial ?? ''; info[p.cod_cadastro] = { colecao: p.colecao, linha: p.linha, fase: p.fase }; }
    }
    const semNome = codigos.filter(c => !out[c]?.trim());
    const celulasNome: Pick<CelulaCatalogo, 'cod_cadastro' | 'campo' | 'valor_planilha'>[] = [];
    for (let de = 0; de < semNome.length; de += 200) {
      const r = await supabase.from('catalogo_planilha_mudanca').select('cod_cadastro,campo,valor_planilha').eq('leitura_id', referencia.data?.id ?? '').eq('campo', 'nome_comercial').in('cod_cadastro', semNome.slice(de, de + 200));
      if (r.error) throw r.error;
      celulasNome.push(...(r.data ?? []));
    }
    return { nomes: completarNomesCatalogo(out, celulasNome), info };
  } });
  useEffect(() => { if (!modalEmExecucao.current) { setSelecionados(new Set()); setEscolhas({}); setPrevia(null); } }, [referencia.data?.id]);
  useEffect(() => {
    if (!progresso || resultado) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [!!progresso, !!resultado]);
  useEffect(() => () => { responderPausa.current?.('parar'); }, []);
  const erroResposta = async (erro: Error, prefixo = '') => {
    if (erro instanceof FunctionsHttpError) {
      const corpo = await erro.context.json().catch(() => null);
      return new ErroCatalogo(prefixo + (corpo?.erro ?? erro.message), erro.context.status, corpo?.codigo);
    }
    return new Error(prefixo + erro.message);
  };
  const tratarErro = async (erro: unknown) => {
    if (deveAtualizarLeitura(erro)) {
      setSelecionados(new Set()); setEscolhas({}); setPrevia(null);
      await qc.invalidateQueries();
      toast.warning('A leitura mudou — a tela foi atualizada.');
    } else { toast.error(formatError(erro)); await qc.invalidateQueries(); }
  };
  const ler = useMutation({ onMutate: () => { setInicioLeitura(new Date().toISOString()); }, mutationFn: async (reprocessar: boolean = false) => {
    // reprocessar=true compara mesmo quando o arquivo não mudou (hash igual).
    const r = await supabase.functions.invoke('catalogo-planilha-ler', { body: { acao: 'ler', reprocessar } });
    if (r.error) throw await erroResposta(r.error);
    if (!r.data?.ok) throw new Error(r.data?.erro); return r.data;
  }, onSuccess: async r => { toast.success(r.status === 'sem_mudanca' ? 'Planilha sem mudança.' : 'Leitura comparada.'); }, onError: async erro => {
    if (erro instanceof ErroCatalogo && erro.codigo === 'leitura_em_andamento') toast.info('Leitura em andamento — aguardando o resultado.');
    else toast.error(formatError(erro));
  }, onSettled: async () => { await qc.invalidateQueries({ queryKey: ['catalogo-planilha-ultima'] }); setInicioLeitura(null); } });
  const resolver = useMutation({ mutationFn: async (p: Previa) => {
    if (p.acao === 'aplicar') {
      const leituraId = p.leituraId;
      if (!leituraId) throw new Error('Leitura não encontrada. Recarregue a tela.');
      const anterior = resultado;
      const inicial = resultadoVazio();
      setResultado(null);
      setProgresso({ total: p.plano.fop.length + p.plano.sncf.reduce((n, d) => n + d.ids.length, 0), processadas: 0, lote: 1, totalLotes: 1, resultado: inicial });
      let feitasSncf = 0;
      for (const d of p.plano.sncf) {
        const r = await supabase.rpc('fn_catalogo_resolver', { p_ids: d.ids, p_acao: d.acao, p_escolha: d.escolha, p_dono: d.dono ?? 'operacoes' });
        if (r.error) throw r.error;
        const data = r.data as { ok: boolean; feitas: number; resultados: { ok: boolean; erro?: string }[] };
        if (!data.ok) throw new Error(agruparMensagens(data.resultados.filter(x => !x.ok).map(x => x.erro)));
        feitasSncf += data.feitas;
      }
      const idsFop = new Set(p.plano.fop);
      const cs = p.celulas.filter(c => idsFop.has(c.id));
      const r = await executarLotesCatalogo(cs, {
        enviar: async ids => {
          const r = await supabase.functions.invoke('catalogo-planilha-aplicar-fop', { body: { leitura_id: leituraId, ids } });
          if (r.error) {
            const e = await erroResposta(r.error);
            throw new FalhaLoteCatalogo(e.message, e instanceof ErroCatalogo ? e.status : undefined, e instanceof ErroCatalogo ? e.codigo : undefined);
          }
          if (!r.data?.ok) throw new FalhaLoteCatalogo(r.data?.erro ?? 'FOP não confirmou a aplicação.', undefined, r.data?.codigo);
          return r.data as RespostaLote;
        },
        identificarErros: async (ids, quantidade) => {
          const encontrados: string[] = [];
          for (let de = 0; de < ids.length; de += 100) {
            const r = await supabase.from('catalogo_planilha_mudanca').select('id,erro,status').in('id', ids.slice(de, de + 100)).eq('leitura_id', leituraId).eq('status', 'pendente').not('erro', 'is', null);
            if (r.error) throw r.error;
            encontrados.push(...(r.data ?? []).filter(c => !!c.erro).map(c => c.id));
          }
          if (encontrados.length !== quantidade) throw new Error(`Esperadas ${quantidade}, encontradas ${encontrados.length}.`);
          return encontrados;
        },
        pausa: mensagem => { setPausa(mensagem); return new Promise(resolve => { responderPausa.current = resolve; }); },
        progresso: p => setProgresso({ ...p, total: p.total + feitasSncf, processadas: p.processadas + feitasSncf, resultado: { ...p.resultado, aplicadas: p.resultado.aplicadas + feitasSncf } }),
      });
      if (!r.mensagem && !r.leituraNova && r.naoEnviadas === 0) {
        const total = cs.length + feitasSncf;
        setProgresso(atual => ({
          total, processadas: total, lote: atual?.totalLotes ?? 1, totalLotes: atual?.totalLotes ?? 1,
          resultado: { ...r, aplicadas: r.aplicadas + feitasSncf },
        }));
        await new Promise(resolve => window.setTimeout(resolve, 600));
      }
      const final = { ...r, aplicadas: r.aplicadas + feitasSncf };
      if (anterior) {
        final.aplicadas += anterior.aplicadas;
        final.conflitos += anterior.conflitos;
        final.naoEnviadas += anterior.naoEnviadas;
        final.lotes += anterior.lotes;
      }
      setResultado(final);
      return null;
    }
    let feitas = 0;
    for (const d of p.plano.sncf) {
      const r = await supabase.rpc('fn_catalogo_resolver', { p_ids: d.ids, p_acao: d.acao, p_escolha: d.escolha, p_dono: d.dono ?? 'operacoes' });
      if (r.error) throw r.error;
      const data = r.data as { ok: boolean; feitas: number; resultados: { ok: boolean; erro?: string }[] };
      if (!data.ok) throw new Error(agruparMensagens(data.resultados.filter(x => !x.ok).map(x => x.erro)));
      feitas += data.feitas;
    }
    return { feitas };
  }, onSuccess: async (r, p) => {
    if (!r) return;
    toast.success(`${r.feitas} células atualizadas.`);
    setPrevia(null); setSelecionados(old => { const n = new Set(old); for (const c of p.celulas) n.delete(c.id); return n; }); setEscolhas({}); await qc.invalidateQueries();
  }, onError: async (erro, p) => {
    if (p.acao === 'aplicar') setResultado({ ...resultadoVazio(), naoEnviadas: p.plano.fop.length, mensagem: formatError(erro) });
    else await tratarErro(erro);
  }, onSettled: () => { emExecucao.current = false; setPausa(null); responderPausa.current = null; } });
  const confirmar = (p: Previa) => {
    if (emExecucao.current) return;
    emExecucao.current = true;
    modalEmExecucao.current = p.acao === 'aplicar';
    resolver.mutate(p);
  };
  const decidirPausa = (acao: 'tentar' | 'parar') => {
    const responder = responderPausa.current;
    responderPausa.current = null;
    setPausa(null);
    responder?.(acao);
  };
  const fecharResultado = async () => {
    setPrevia(null); setProgresso(null); setResultado(null); modalEmExecucao.current = false;
    setSelecionados(new Set()); setEscolhas({}); await qc.invalidateQueries();
  };
  const [gerandoV2, setGerandoV2] = useState(false);
  const gerarV2 = async () => {
    setGerandoV2(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sessão expirada. Entre de novo.');
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/catalogo-planilha-gerar-v2`, { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY } });
      if (!r.ok) { const t = await r.text(); let m = t; try { const j = JSON.parse(t); m = j.erro ?? j.error ?? j.message ?? t; } catch { /* texto */ } throw new Error(m || `Erro ${r.status}`); }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'catalogo_fetely_completo_v2.xlsx'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) { toast.error(formatError(e)); } finally { setGerandoV2(false); }
  };
  const copiar = async () => {
    const path = ultima.data?.storage_path; if (!path) return;
    const r = await supabase.storage.from('catalogo-planilha').createSignedUrl(path, 300);
    if (r.error) { toast.error(r.error.message); return; }
    window.open(r.data.signedUrl, '_blank', 'noopener,noreferrer');
  };
  const rotulos = Object.fromEntries((matriz.data ?? []).map(m => [m.campo, m.rotulo]));
  const blocoDe = Object.fromEntries((matriz.data ?? []).map(m => [m.campo, m.bloco]));
  const pendentesTodas = (lista.data ?? []).filter(c => ['operacoes', 'produto'].includes(c.dono) && ['mudanca', 'conflito', 'erro'].includes(c.tipo));
  const camposPendentes = new Set(pendentesTodas.map(c => c.campo));
  const semRotulo = [...camposPendentes].filter(c => !rotulos[c]);
  const ctx = { nomes: nomes.data?.nomes ?? {}, blocoDe, info: nomes.data?.info };
  const recorte = filtrarCelulas(lista.data ?? [], filtro, ctx);
  const camposRecorte = new Set(recorte.map(c => c.campo));
  const alertasRecorte = filtrarAlertasNf(alertasNf.data ?? [], filtro, ctx);
  const colunas = colunasComAlertasNf((matriz.data ?? []).filter(m => camposRecorte.has(m.campo)), matriz.data ?? [], alertasRecorte.length);
  const opcoes = (d: DimensaoCatalogo) => contarOpcoesComAlertasNf(lista.data ?? [], alertasNf.data ?? [], filtro, ctx, d);
  const cont = (o: Record<string, { produtos: number; celulas: number }>, v: string) => o[v] ? ` (${o[v].produtos} prod · ${o[v].celulas} cél.)` : ' (0)';
  const ordenar = (o: Record<string, unknown>, sel: string[]) => [...new Set([...Object.keys(o), ...sel])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const oColecao = opcoes('colecoes'), oLinha = opcoes('linhas'), oFase = opcoes('fase'), oBloco = opcoes('bloco'), oDono = opcoes('dono'), oNatureza = opcoes('natureza'), oCampo = opcoes('campo'), oTipo = opcoes('tipo');
  const mudancasDono = { operacoes: pendentesTodas.filter(c => c.tipo === 'mudanca' && c.dono === 'operacoes').length, produto: pendentesTodas.filter(c => c.tipo === 'mudanca' && c.dono === 'produto').length };
  const faixas = colunas.reduce<{ bloco: string; n: number }[]>((acc, m) => { const u = acc[acc.length - 1]; if (u?.bloco === m.bloco) u.n++; else acc.push({ bloco: m.bloco, n: 1 }); return acc; }, []);
  const porBloco = totaisPorBloco(pendentesTodas, blocoDe);
  const blocos = [...new Set((matriz.data ?? []).map(m => m.bloco))].filter(b => porBloco[b] || b === blocoDe.ncm && !!alertasNf.data?.length);
  const produtos = integrarAlertasNf(agruparCatalogo(lista.data ?? [], ctx.nomes, filtro, blocoDe, ctx.info), alertasRecorte);
  const selecionavel = (c: CelulaCatalogo) => (c.campo !== 'colecao' || !!colecoes.data) && celulaSelecionavel(c, colecoes.data ?? []);
  const novasColecoes = colecoes.data ? detectarColecoesNovas(lista.data ?? [], colecoes.data) : [];
  const selecionadas = (lista.data ?? []).filter(c => selecionados.has(c.id) && selecionavel(c));
  const resumo = resumoSelecao(selecionadas);
  // Both owners go to the FOP; unknown collections wait for human registration.
  const aplicacoes = planoCatalogo(selecionadas, 'aplicar', escolhas);
  const descartes = planoCatalogo(selecionadas, 'descartar', escolhas);
  const temPlano = (p: PlanoCatalogo) => p.sncf.length + p.fop.length > 0;
  const semCadastro = [...new Set((lista.data ?? []).filter(m => m.tipo === 'sem_cadastro').map(m => m.cod_cadastro))].sort();
  const erros = pendentesTodas.filter(m => m.tipo === 'erro' || !!m.erro);
  const totais = estadoLeitura.totais;
  const paginas = Math.max(1, Math.ceil(produtos.length / TAMANHO_PAGINA));
  const pagina = Math.max(1, Math.min(filtro.pagina, paginas));
  const visiveis = produtos.slice((pagina - 1) * TAMANHO_PAGINA, pagina * TAMANHO_PAGINA);
  const elegiveis = recorte.filter(selecionavel);
  const todos = elegiveis.length > 0 && elegiveis.every(c => selecionados.has(c.id));
  const alguns = elegiveis.some(c => selecionados.has(c.id));
  const marcar = (cs: CelulaCatalogo[], v: boolean) => setSelecionados(old => { const n = new Set(old); for (const c of cs) { if (v) n.add(c.id); else n.delete(c.id); } return n; });
  const carregando = alertasNf.isLoading || lista.isLoading || referencia.isLoading || matriz.isLoading || nomes.isLoading || colecoes.isLoading || fases.isLoading;
  const falhas = [alertasNf.error, ultima.error, referencia.error, lista.error, matriz.error, nomes.error, colecoes.error, fases.error, autoDimensoes.error, !matriz.isLoading && semRotulo.length ? `Campos sem rótulo na matriz: ${semRotulo.length}.` : null].filter(Boolean);
  const [textoLongo, setTextoLongo] = useState<{ c: CelulaCatalogo; codigo: string; nome: string; rotulo: string } | null>(null);
  const abrirPreviaCelula = (acao: 'aplicar' | 'descartar', c: CelulaCatalogo) => { setTextoLongo(null); setProgresso(null); setResultado(null); setPrevia({ acao, plano: planoCatalogo([c], acao, escolhas), celulas: [c], leituraId: referencia.data?.id }); };
  const abrirPrevia = (acao: 'aplicar' | 'descartar', plano: PlanoCatalogo) => { setProgresso(null); setResultado(null); setPrevia({ acao, plano, celulas: selecionadas, leituraId: referencia.data?.id }); };

  return <section className="space-y-4 border-y py-4" id="atualizacao-do-dia">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1"><h2 className="text-lg font-semibold">Atualização do dia</h2>
        {!!autoDimensoes.data && <p className="text-xs text-muted-foreground">{autoDimensoes.data} valores cadastrados automaticamente</p>}
        {ultima.data && !lendoPlanilha && !estadoLeitura.erro && <p className="text-sm font-medium">{texto(totais.mudanca ?? 0)} mudanças (Operações {mudancasDono.operacoes} · Produto {mudancasDono.produto}) · <span className="text-warning">{texto(totais.conflito ?? 0)} conflitos</span> · <span className="text-destructive">{texto(totais.erro ?? 0)} erros</span> · {texto(totais.sem_cadastro ?? 0)} sem cadastro</p>}
        <p className="text-sm text-warning">{alertasNf.isLoading ? '…' : alertasNf.data?.length ?? 0} alertas NF</p>
        {!!blocos.length && <p className="text-xs text-muted-foreground">{blocos.map(b => `${legivel(b)}: ${porBloco[b] ?? 0} mudanças${b === blocoDe.ncm ? ` · ${alertasNf.data?.length ?? 0} alertas NF` : ''}`).join(' · ')}</p>}
        <p className="text-xs text-muted-foreground">{ultima.isLoading ? 'Lendo…' : ultima.data ? `${ultima.data.status.replace(/_/g, ' ')} · ${fmtDataHora(ultima.data.lida_em)}` : 'Nenhuma leitura.'}</p>
        {referencia.data && ultima.data?.id !== referencia.data.id && <p className="text-xs text-muted-foreground">Pendências da leitura de {fmtDataHora(referencia.data.lida_em)}</p>}
      </div>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void copiar()} disabled={!ultima.data?.storage_path}><Download className="mr-2 h-4 w-4" />Cópia da planilha</Button><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Gerar planilha v2" size="sm" variant="outline" disabled={gerandoV2} onClick={() => void gerarV2()}><Download className="mr-2 h-4 w-4" />{gerandoV2 ? 'Gerando…' : 'Gerar planilha v2'}</BotaoGuardado><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Ler catálogo" size="sm" disabled={lendoPlanilha} onClick={() => ler.mutate(false)}>{lendoPlanilha ? <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="mr-2 h-4 w-4" />}{lendoPlanilha ? 'Lendo a planilha…' : 'Ler agora'}</BotaoGuardado><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Ler de novo comparando" size="sm" variant="outline" disabled={lendoPlanilha} title="Compara a planilha com o SNCF mesmo que o arquivo não tenha mudado" onClick={() => ler.mutate(true)}><RefreshCw className="mr-2 h-4 w-4" />Ler de novo comparando</BotaoGuardado></div>
    </div>
    {lendoPlanilha && <div role="status" className="flex items-center gap-2 rounded-md bg-info/10 p-3 text-sm text-info"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{ler.isPending ? 'Lendo a planilha…' : 'Leitura em andamento'} desde {fmtDataHora(estadoLeitura.inicio ?? inicioLeitura ?? ultima.data?.lida_em ?? '')}</div>}
    {estadoLeitura.erro && <Alert variant="destructive"><AlertDescription className="whitespace-pre-wrap break-words">{fmtDataHora(ultima.data?.lida_em ?? '')} · {estadoLeitura.erro}</AlertDescription></Alert>}
    {estadoLeitura.avisos.map(aviso => <p key={aviso} className="text-xs text-muted-foreground">{aviso}</p>)}
    {falhas.map((e, i) => <Alert key={i} variant="destructive"><AlertDescription>{formatError(e)}</AlertDescription></Alert>)}
    {seletor}
    <TabsContent value="novos" className="space-y-4">
      <p className="text-sm text-muted-foreground">Produtos que estão na planilha e ainda não existem no sistema.</p>
      {estadoLeitura.v2 ? referencia.data && <ProdutosNovosCatalogo totais={referencia.data.totais} leituraId={referencia.data.id} /> : <>
        <p className="text-sm text-muted-foreground">A planilha atual não tem a aba Códigos e EAN</p>
        {!!semCadastro.length && <div className="border-t pt-2"><div className="flex flex-wrap items-center gap-1"><Button variant="ghost" size="sm" aria-expanded={semCadastroAberto} onClick={() => setSemCadastroAberto(v => !v)}>{semCadastroAberto ? <ChevronDown className="mr-2 h-4 w-4" /> : <ChevronRight className="mr-2 h-4 w-4" />}{semCadastro.length} códigos sem cadastro ({semCadastro[0]}–{semCadastro[semCadastro.length - 1]})</Button><span className="text-sm text-muted-foreground">Produto novo nasce só pela planilha do catálogo (aba "Códigos e EAN").</span></div>{semCadastroAberto && <div className="max-h-48 overflow-auto p-3 font-mono text-sm text-muted-foreground">{semCadastro.join(' · ')}</div>}</div>}
      </>}
    </TabsContent>
    <TabsContent value="ajustes" className="space-y-4">
    <p className="text-sm text-muted-foreground">O que o time mudou na planilha em produtos que já existem.</p>
    <ColecoesNovasCatalogo novas={novasColecoes} />
    {!!alertasNf.data?.length && <p className="text-xs text-muted-foreground">Se a planilha estiver errada, corrija na planilha; o alerta some na próxima leitura.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-52 flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input aria-label="Buscar código ou nome" placeholder="Código ou nome comercial" className="pl-9" value={filtro.busca} onChange={e => setFiltro({ busca: e.target.value, pagina: 1 })} /></div>
      <FiltroMultiSelect label="Coleção" opcoes={ordenar(oColecao, listaFiltro(filtro.colecoes))} selecionados={listaFiltro(filtro.colecoes)} rotulo={v => v + cont(oColecao, v)} onChange={v => setFiltro({ colecoes: juntarFiltro(v), pagina: 1 })} className="h-10" />
      <FiltroMultiSelect label="Linha" opcoes={ordenar(oLinha, listaFiltro(filtro.linhas))} selecionados={listaFiltro(filtro.linhas)} rotulo={v => v + cont(oLinha, v)} onChange={v => setFiltro({ linhas: juntarFiltro(v), pagina: 1 })} className="h-10" />
      <MultiSelectFilter label="Todas as fases" plural="fases" opcoes={(fases.data ?? []).map(f => ({ valor: f.slug, rotulo: f.nome ?? f.slug, contagem: oFase[f.slug]?.produtos ?? 0 }))} selecionados={lerFiltroProduto(filtro.fase)} onChange={(v) => setFiltro({ fase: v.length ? escreverLista(v) : 'todos', pagina: 1 })} className="w-52 h-10" />
      <Select value={filtro.bloco} onValueChange={bloco => setFiltro({ bloco, campo: 'todos', pagina: 1 })}><SelectTrigger className="w-56" aria-label="Filtrar por bloco"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os blocos</SelectItem>{blocos.map(b => <SelectItem key={b} value={b}>{legivel(b)}{cont(oBloco, b)}</SelectItem>)}</SelectContent></Select>
      <Select value={filtro.dono} onValueChange={dono => setFiltro({ dono, pagina: 1 })}><SelectTrigger className="w-56" aria-label="Filtrar por dono"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os donos</SelectItem>{([['operacoes', 'Operações'], ['produto', 'Produto']] as const).map(([v, r]) => <SelectItem key={v} value={v}>{r}{cont(oDono, v)}</SelectItem>)}</SelectContent></Select>
      <Select value={filtro.natureza} onValueChange={natureza => setFiltro({ natureza, pagina: 1 })}><SelectTrigger className="w-64" aria-label="Filtrar por natureza"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Toda natureza</SelectItem>{([['preencher', 'Preencher vazio'], ['alterar', 'Alterar valor existente']] as const).map(([v, r]) => <SelectItem key={v} value={v}>{r}{cont(oNatureza, v)}</SelectItem>)}</SelectContent></Select>
      <Select value={filtro.campo} onValueChange={campo => setFiltro({ campo, pagina: 1 })}><SelectTrigger className="w-56" aria-label="Filtrar por campo"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os campos</SelectItem>{(matriz.data ?? []).filter(m => oCampo[m.campo] || m.campo === filtro.campo || m.campo === 'ncm' && !!alertasNf.data?.length).map(m => <SelectItem key={m.campo} value={m.campo}>{m.rotulo}{cont(oCampo, m.campo)}</SelectItem>)}</SelectContent></Select>
      <Select value={filtro.tipo} onValueChange={tipo => setFiltro({ tipo, pagina: 1 })}><SelectTrigger className="w-52" aria-label="Filtrar por tipo"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os tipos</SelectItem>{([['mudanca', 'Mudança'], ['conflito', 'Conflito'], ['erro', 'Erro'], ['alerta_nf', 'Alerta NF']] as const).map(([v, r]) => <SelectItem key={v} value={v}>{r}{cont(oTipo, v)}</SelectItem>)}</SelectContent></Select>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-sm"><Checkbox aria-label="Selecionar todos do filtro" checked={todos ? true : alguns ? 'indeterminate' : false} disabled={!elegiveis.length || resolver.isPending} onCheckedChange={v => marcar(elegiveis, v === true)} />Selecionar todos do filtro <span className="text-muted-foreground">({elegiveis.length} células)</span></label>
      <div className="flex gap-2"><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Aplicar catálogo" size="sm" disabled={!temPlano(aplicacoes) || resolver.isPending} onClick={() => abrirPrevia('aplicar', aplicacoes)}><Check className="mr-2 h-4 w-4" />Aplicar ({selecionadas.length})</BotaoGuardado><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Descartar catálogo" variant="outline" size="sm" disabled={!temPlano(descartes) || resolver.isPending} onClick={() => abrirPrevia('descartar', descartes)}><X className="mr-2 h-4 w-4" />Descartar ({selecionadas.length})</BotaoGuardado></div>
    </div>
    {selecionadas.some(c => c.tipo === 'conflito' && !escolhas[c.id]) && <p className="text-sm text-warning">Há conflitos selecionados sem escolha de planilha ou sistema.</p>}
    <div className="max-w-full overflow-hidden rounded-md border bg-card card-shadow"><Table containerClassName="max-h-[calc(100vh-9rem)] min-h-[18rem]" className="min-w-[1000px] w-max border-separate border-spacing-0"><TableHeader className="sticky top-0 z-20 bg-muted"><TableRow><TableHead colSpan={2} className="sticky left-0 z-30 border-r" />{faixas.map(f => <TableHead key={f.bloco} colSpan={f.n} className="h-8 border-l text-xs font-semibold uppercase tracking-wide">{legivel(f.bloco)}</TableHead>)}</TableRow><TableRow><TableHead className="sticky left-0 z-30 w-10 min-w-10" /><TableHead className="sticky left-10 z-30 w-64 min-w-64 border-r">Produto</TableHead>{colunas.map(m => { const cs = recorte.filter(c => c.campo === m.campo && selecionavel(c)); const n = cs.filter(c => selecionados.has(c.id)).length; return <TableHead key={m.campo} className="min-w-40 border-l"><span className="flex items-center gap-2"><Checkbox aria-label={`Selecionar coluna ${m.rotulo}`} checked={n && n === cs.length ? true : n ? 'indeterminate' : false} disabled={!cs.length || resolver.isPending} onCheckedChange={v => marcar(cs, v === true)} />{m.rotulo}</span>{(() => { const cf = cs.filter(c => c.tipo === 'conflito' && selecionados.has(c.id)); if (!cf.length) return null; const atual = cf.every(c => escolhas[c.id] === 'planilha') ? 'planilha' : cf.every(c => escolhas[c.id] === 'sistema') ? 'sistema' : ''; return <RadioGroup aria-label={`Escolha para todos os conflitos selecionados de ${m.rotulo}`} value={atual} disabled={resolver.isPending} onValueChange={v => { if (v === 'planilha' || v === 'sistema') setEscolhas(old => { const n = { ...old }; for (const c of cf) n[c.id] = v; return n; }); }} className="mt-1 flex flex-wrap items-center gap-2 text-xs font-normal"><span className="text-muted-foreground">Todos:</span>{(['planilha', 'sistema'] as const).map(v => <label key={v} className="flex items-center gap-1"><RadioGroupItem value={v} className="h-3 w-3" />{v === 'planilha' ? 'Planilha' : 'Sistema'}</label>)}</RadioGroup>; })()}</TableHead>; })}</TableRow></TableHeader><TableBody>
      {!falhas.length && !carregando && visiveis.map(p => <TableRow key={p.codigo} className="group bg-card hover:bg-muted/50"><TableCell className="sticky left-0 z-10 w-10 min-w-10 bg-card align-top group-hover:bg-muted"><Checkbox aria-label={`Selecionar produto ${p.codigo}`} checked={(() => { const cs = p.celulas.filter(selecionavel); const n = cs.filter(c => selecionados.has(c.id)).length; return n && n === cs.length ? true : n ? 'indeterminate' : false; })()} disabled={!p.celulas.some(selecionavel) || resolver.isPending} onCheckedChange={v => marcar(p.celulas.filter(selecionavel), v === true)} /></TableCell><TableCell className="sticky left-10 z-10 w-64 min-w-64 border-r bg-card align-top group-hover:bg-muted"><p className="font-mono text-sm font-semibold">{p.codigo}</p><p className="mt-1 text-sm">{p.nome || 'Nome comercial não informado'}</p></TableCell>{colunas.map(m => {
        const c = p.celulas.find(c => c.campo === m.campo);
        const alertas = m.campo === 'ncm' ? p.alertas : [];
        return <TableCell key={m.campo} className={`align-top border-l ${alertas.length || c?.tipo === 'conflito' ? 'bg-warning/10' : c?.tipo === 'erro' ? 'bg-destructive/10' : c && naturezaCelula(c) === 'alterar' ? 'bg-warning/5' : ''}`}>
          {c && ['mudanca', 'conflito'].includes(c.tipo) && <Checkbox className="mb-2" aria-label={`Selecionar célula ${p.codigo} ${m.rotulo}`} checked={selecionavel(c) && selecionados.has(c.id)} disabled={!selecionavel(c) || resolver.isPending} onCheckedChange={v => marcar([c], v === true)} />}
          {c && colecaoNaoCadastrada(c, colecoes.data ?? []) && <p className="mb-2 text-xs text-warning">coleção não cadastrada</p>}
          {alertas.map(a => <div key={a.id} className="mb-3 space-y-2 text-sm"><Badge variant="outline" className="border-warning/50 font-medium text-warning">Alerta NF</Badge><p className="break-words">NF {a.nf_numero}: {a.ncm_nf} · planilha: {a.ncm_cadastro}</p><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Confirmar planilha" size="sm" variant="outline" disabled={confirmarNf.isPending} onClick={() => confirmarNf.mutate(a)}>{confirmarNf.isPending && confirmarNf.variables?.id === a.id ? 'Confirmando…' : 'Confirmar planilha'}</BotaoGuardado></div>)}
          {!c ? alertas.length ? null : <span className="text-muted-foreground">—</span> : c.tipo === 'erro' ? <div className="space-y-1 text-sm text-destructive"><p className="font-medium">Erro</p><p>{c.erro}</p><p className="break-words">Planilha: {texto(c.valor_planilha)}</p></div> : c.tipo === 'conflito' ? <div className="space-y-2 text-xs"><p className="font-semibold text-warning">Conflito</p><div className="space-y-1 break-words"><p><span className="text-muted-foreground">Base:</span> {texto(c.valor_base)}</p><p><span className="text-muted-foreground">Sistema:</span> {texto(c.valor_sistema)}</p><p><span className="text-muted-foreground">Planilha:</span> {texto(c.valor_planilha)}</p></div>{c.erro && <p className="text-destructive">{c.erro}</p>}<RadioGroup aria-label={`Escolha para ${p.codigo} ${m.rotulo}`} value={escolhas[c.id] ?? ''} disabled={resolver.isPending} onValueChange={v => { if (v === 'planilha' || v === 'sistema') setEscolhas(old => ({ ...old, [c.id]: v })); }} className="flex flex-wrap gap-3">{(['planilha', 'sistema'] as const).map(v => <label key={v} className="flex items-center gap-1"><RadioGroupItem value={v} />{v === 'planilha' ? 'Planilha' : 'Sistema'}</label>)}</RadioGroup></div> : (texto(c.valor_planilha).length > LIMITE_TEXTO_CELULA || texto(c.valor_sistema).length > LIMITE_TEXTO_CELULA) ? <button type="button" className="block w-full max-w-xs text-left text-sm hover:underline" onClick={() => setTextoLongo({ c, codigo: p.codigo, nome: p.nome || '', rotulo: m.rotulo })}><span className="block truncate font-medium">{resumoTexto(texto(c.valor_planilha))}</span><span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">{valorSistemaVazio(c.valor_sistema) ? 'novo' : <Badge variant="outline" className="border-warning/50 px-1.5 py-0 text-[10px] text-warning">alterado</Badge>}· ver texto completo</span>{c.erro && <span className="block text-xs text-destructive">{c.erro}</span>}</button> : <div className="flex flex-wrap items-baseline gap-1 text-sm break-words">{valorSistemaVazio(c.valor_sistema) ? <span className="text-muted-foreground">novo:</span> : <><span className="text-warning line-through decoration-warning/50">{texto(c.valor_sistema)}</span><span className="text-warning">→</span></>}<span className="font-medium">{texto(c.valor_planilha)}</span>{c.erro && <p className="w-full text-xs text-destructive">{c.erro}</p>}</div>}
        </TableCell>;
      })}</TableRow>)}
      {(carregando || !visiveis.length || !!falhas.length) && <TableRow><TableCell colSpan={colunas.length + 2} className="py-8 text-center text-muted-foreground">{falhas.length ? 'Não foi possível carregar a revisão.' : carregando ? 'Carregando produtos…' : 'Nenhuma pendência neste filtro.'}</TableCell></TableRow>}
    </TableBody></Table></div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{produtos.length} produtos · {recorte.length} células de comparação · {alertasRecorte.length} alertas NF no filtro · <strong className="text-foreground">{resumo.produtos} produtos · {resumo.celulas} células selecionadas (Operações {resumo.operacoes} · Produto {resumo.produto})</strong></span><div className="flex items-center gap-2"><Button variant="outline" size="icon" aria-label="Página anterior do catálogo" disabled={pagina === 1} onClick={() => setFiltro({ pagina: pagina - 1 })}><ChevronLeft className="h-4 w-4" /></Button><span>Página {pagina} de {paginas}</span><Button variant="outline" size="icon" aria-label="Próxima página do catálogo" disabled={pagina === paginas} onClick={() => setFiltro({ pagina: pagina + 1 })}><ChevronRight className="h-4 w-4" /></Button></div></div>
    {!!erros.length && <div className="border-t pt-2"><Button variant="ghost" size="sm" className="text-destructive" aria-expanded={errosAberto} onClick={() => setErrosAberto(v => !v)}>{errosAberto ? <ChevronDown className="mr-2 h-4 w-4" /> : <ChevronRight className="mr-2 h-4 w-4" />}{erros.length} erros</Button>{errosAberto && <div className="max-h-48 overflow-auto space-y-2 p-3 text-sm">{erros.map(c => <p key={c.id}><strong>{c.cod_cadastro}</strong> · {rotulos[c.campo] ?? 'Campo não identificado na matriz'} · <span className="text-destructive">{c.erro}</span></p>)}</div>}</div>}
    <Sheet open={!!textoLongo} onOpenChange={o => { if (!o) setTextoLongo(null); }}><SheetContent className="flex w-full flex-col gap-4 bg-card sm:max-w-xl">{textoLongo && <><SheetHeader><SheetTitle>{textoLongo.rotulo}</SheetTitle><SheetDescription><span className="font-mono font-semibold">{textoLongo.codigo}</span> · {textoLongo.nome || 'Nome comercial não informado'}</SheetDescription></SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1"><section><p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Antes</p><div className="whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-sm">{valorSistemaVazio(textoLongo.c.valor_sistema) ? <span className="text-muted-foreground">(vazio)</span> : texto(textoLongo.c.valor_sistema)}</div></section><section><p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Depois</p><div className="whitespace-pre-wrap break-words rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">{texto(textoLongo.c.valor_planilha)}</div></section>{textoLongo.c.erro && <p className="text-sm text-destructive">{textoLongo.c.erro}</p>}</div>
      <div className="flex gap-2 border-t pt-3"><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Aplicar catálogo" size="sm" disabled={!selecionavel(textoLongo.c) || !temPlano(planoCatalogo([textoLongo.c], 'aplicar', escolhas)) || resolver.isPending} onClick={() => abrirPreviaCelula('aplicar', textoLongo.c)}><Check className="mr-2 h-4 w-4" />Aplicar</BotaoGuardado><BotaoGuardado slug="acao.produto_importar_planilha_cadastro" rotuloAcao="Descartar catálogo" variant="outline" size="sm" disabled={!selecionavel(textoLongo.c) || !temPlano(planoCatalogo([textoLongo.c], 'descartar', escolhas)) || resolver.isPending} onClick={() => abrirPreviaCelula('descartar', textoLongo.c)}><X className="mr-2 h-4 w-4" />Descartar</BotaoGuardado></div></>}</SheetContent></Sheet>
    <Dialog open={!!previa} onOpenChange={o => { if (!o && !resolver.isPending) { if (resultado) void fecharResultado(); else setPrevia(null); } }}><DialogContent className={`max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto ${resolver.isPending ? '[&>button:last-child]:hidden' : ''}`} onEscapeKeyDown={e => { if (resolver.isPending) e.preventDefault(); }} onInteractOutside={e => { if (resolver.isPending) e.preventDefault(); }}><DialogHeader><DialogTitle>{resultado ? 'Resumo da aplicação' : `Confirmar ${previa?.acao === 'descartar' ? 'descarte' : 'aplicação'} · ${previa?.celulas.length} células`}</DialogTitle></DialogHeader>
      {progresso && !resultado ? <div className="space-y-4" aria-live="polite">
        <p className="text-sm font-medium">Aplicando {progresso.processadas} de {progresso.total} · lote {progresso.lote} de {progresso.totalLotes}</p>
        <Progress value={progresso.total ? progresso.processadas / progresso.total * 100 : 0} aria-label="Progresso da aplicação" />
        <div className="flex flex-wrap gap-4 text-sm"><span className="text-success">✓ {progresso.resultado.aplicadas} aplicadas</span><span className="text-warning">⚠ {progresso.resultado.conflitos} conflitos</span><span className="text-destructive">✗ {progresso.resultado.erros} erros</span></div>
        {pausa && <Alert variant="destructive"><AlertDescription className="space-y-3"><p className="break-words">{pausa}</p><div className="flex flex-wrap gap-2"><Button onClick={() => decidirPausa('tentar')}>Tentar de novo</Button><Button variant="outline" onClick={() => decidirPausa('parar')}>Parar</Button></div></AlertDescription></Alert>}
      </div> : resultado ? <div className="space-y-4 text-sm" aria-live="polite">
        <div className="grid grid-cols-2 gap-3"><p className="text-success">✓ {resultado.aplicadas} aplicadas</p><p className="text-warning">⚠ {resultado.conflitos} conflitos</p><p className="text-destructive">✗ {resultado.erros} erros</p><p className="text-muted-foreground">{resultado.naoEnviadas} não enviadas</p></div>
        {resultado.mensagem && <Alert variant="destructive"><AlertDescription className="break-words">{resultado.mensagem}</AlertDescription></Alert>}
        {!!resultado.motivos.length && <div className="max-h-48 space-y-2 overflow-auto">{motivosAgrupados(resultado.motivos).map(m => <p key={m.mensagem} className="break-words text-destructive">{m.quantidade} × {m.mensagem}</p>)}</div>}
        {!!resultado.conflitos && <p className="text-warning">{resultado.conflitos} conflitos aguardam escolha planilha/sistema na lista.</p>}
        <DialogFooter className="gap-2">
          {resultado.leituraNova ? <Button onClick={() => void fecharResultado()}>Recarregar</Button> : !!resultado.idsErro.length && <Button disabled={resolver.isPending} onClick={() => { if (previa) { const ids = new Set(resultado.idsErro); confirmar({ ...previa, plano: { sncf: [], fop: resultado.idsErro }, celulas: previa.celulas.filter(c => ids.has(c.id)) }); } }}>Reenviar {resultado.idsErro.length} com erro</Button>}
          <Button variant="outline" onClick={() => void fecharResultado()}>Fechar</Button>
        </DialogFooter>
      </div> : <>
        {previa?.acao === 'aplicar' && !!previa.plano.fop.length && <p className="text-sm text-muted-foreground">{previa.plano.fop.length} células (Produto e fiscais) serão gravadas no FOP; só ficam aplicadas quando o FOP confirmar.</p>}
        <div className="max-h-80 overflow-auto text-sm">{previa?.celulas.map(c => { const d = previa.plano.sncf.find(d => d.ids.includes(c.id)); const vaiPlanilha = previa.plano.fop.includes(c.id) || d?.escolha === 'planilha'; return <p key={c.id} className="border-b py-2">{c.cod_cadastro} · {rotulos[c.campo] ?? 'Campo não identificado na matriz'}: {texto(c.valor_sistema)} → {texto(vaiPlanilha ? c.valor_planilha : c.valor_sistema)}</p>; })}</div>
        <DialogFooter><Button variant="outline" disabled={resolver.isPending} onClick={() => setPrevia(null)}>Voltar</Button><Button disabled={resolver.isPending} onClick={() => { if (previa) confirmar(previa); }}>Confirmar</Button></DialogFooter>
      </>}
    </DialogContent></Dialog>
    </TabsContent>
  </section>;
}
