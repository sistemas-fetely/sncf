import json, collections
r=json.load(open('/tmp/seg/usos.json'))
S28="conta_cliente_alocacao contas_pagar_documentos contas_pagar_historico contas_pagar_itens evento_titulo extrato_importacoes fatura_cartao_lancamentos fatura_frete_lancamentos faturas_cartao faturas_frete importacao_fonte_conta planilha_fatura_vinculo regras_classificacao_extrato regras_pagamento_pedido regua_cobranca_acoes_log remessas_safra safra_motivos_rejeicao safra_ocorrencias_retorno safrapay_link_pagamento safrapay_liquidacao safrapay_venda shopify_pagamento_ref titulo_instrumento_log titulo_movimentacao_rateio xpm_cobranca xpm_fatura xpm_fatura_detalhe xpm_fatura_linha".split()
R21="conta_cliente_alocacao extrato_importacoes fatura_cartao_lancamentos fatura_frete_lancamentos faturas_cartao faturas_frete importacao_fonte_conta planilha_fatura_vinculo regras_classificacao_extrato regras_pagamento_pedido remessas_safra safra_motivos_rejeicao safra_ocorrencias_retorno safrapay_link_pagamento safrapay_liquidacao shopify_pagamento_ref titulo_movimentacao_rateio xpm_cobranca xpm_fatura xpm_fatura_detalhe xpm_fatura_linha".split()
B12="comprovantes-pagamento financeiro-docs faturas-cartao faturas-frete xpm-faturas ofx-stage pacotes-contador contabil comissao-documento-fiscal consignado-acertos documentos-despesa comprovantes-reembolso".split()
agg=collections.OrderedDict()
def add(tipo,obj,acao,tela,conf,ev,rotas):
  k=(tipo,obj,acao,tela); a=agg.setdefault(k,dict(conf=conf,ev=[],rotas=set()))
  if conf=='alta': a['conf']='alta'
  a['ev'].append(ev); a['rotas']|=set(rotas)
for x in r:
  tipo,obj,acao=x['tipo'],x['objeto'],x['acao']
  if tipo=='tabela' and (obj not in S28 or (acao=='ler' and obj not in R21)): continue
  telas={k:v for k,v in x['telas'].items() if k not in ('null',None)}
  semslug=[v for k,v in x['telas'].items() if k in ('null',None)]
  if not x['telas']:
    add(tipo,obj,acao,None,'sem_tela',x['arquivo']+(' — componente global' if x['glob'] else ' — sem rota'),[])
  for v in semslug: add(tipo,obj,acao,None,'sem_tela',x['arquivo']+' — rota sem tela_slug',v)
  conf='alta' if len(telas)==1 else 'baixa'
  for k,v in telas.items(): add(tipo,obj,acao,k,conf,x['arquivo'],v)
rows=[]
ABERTA_CFG={'regras_pagamento_pedido','safra_motivos_rejeicao','safra_ocorrencias_retorno'}
JA={'contabil'}
for (tipo,obj,acao,tela),a in agg.items():
  rec='mapear'; obs=None
  if tipo=='tabela' and acao=='ler':
    n=len({t for (tp,o,ac,t) in agg if tp==tipo and o==obj and ac=='ler' and t})
    if obj in ABERTA_CFG: rec='manter_aberta'; obs=f'Tabela de log/config lida por {n} tela(s), muitas via views: manter leitura aberta e travar só a escrita.'
    elif n>=4: rec='manter_aberta'; obs=f'Lida por {n} telas, a maioria via views security_invoker; manter aberta.'
  if tipo=='bucket' and obj in JA: rec='ja_travado'; obs='Já travado por pasta (políticas por ação); não trocar.'
  if tipo=='bucket' and obj=='pacotes-contador' and acao!='ler': rec='ja_travado'; obs='Escrita já é só super_admin; o envio pela tela de Documentos pendentes falha hoje para quem não é super_admin.'
  if a['conf']=='baixa' and not obs: obs='Uso compartilhado por '+str(len({t for (tp,o,ac,t) in agg if tp==tipo and o==obj and ac==acao and t}))+' telas'
  ev='; '.join(sorted(set(a['ev']))[:2])+(f' (+{len(set(a["ev"]))-2})' if len(set(a['ev']))>2 else '')+' → '+', '.join(sorted(a['rotas']))
  rows.append((tipo,obj,acao,tela,a['conf'],rec,ev.replace('src/',''),obs))
# lacunas: verbos sem uso no front
for t in S28:
  for ac in (['ler'] if t in R21 else [])+['criar','editar','apagar']:
    if not any(k[0]=='tabela' and k[1]==t and k[2]==ac for k in agg):
      obs=None
      if t=='contas_pagar_historico' and ac=='criar': obs='Gatilho registrar_historico_status (SECURITY INVOKER) grava aqui a cada mudança de status em contas_pagar_receber: ver linha funcao.'
      rows.append(('tabela',t,ac,None,'sem_tela','so_servico','sem uso no front',obs))
for b in B12:
  for ac in ['ler','criar','editar','apagar']:
    if not any(k[0]=='bucket' and k[1]==b and k[2]==ac for k in agg):
      rec='ja_travado' if b in JA else 'so_servico'
      rows.append(('bucket',b,ac,None,'sem_tela',rec,'sem uso no front',None))
E=[('edge','conciliar-agrupado','editar',None,'sem_tela','saida_b','supabase/functions/conciliar-agrupado/index.ts:21 (cliente com JWT do usuário grava contas_pagar_receber, movimentacoes_bancarias, conciliacoes_agrupadas)','Nenhuma tela nem edge chama hoje. Toca o escopo só via gatilho de histórico. Se voltar a ser usada: gravar com service_role checando usuario_tem_acao(acao.pagar_vincular).'),
('edge','enriquecer-conta-qive','editar',None,'sem_tela','saida_b','supabase/functions/enriquecer-conta-qive/index.ts:42 (JWT do usuário faz update em contas_pagar_receber)','Nenhuma tela nem edge chama hoje. Toca o escopo só via gatilho de histórico. Se voltar a ser usada: service_role + usuario_tem_acao(acao.pagar_transicionar).')]
for e,l in [('baixar-remessa-safra',137),('enviar-email-pagamento',79),('enviar-pacote-contador',65),('gerar-boleto-pdf',322),('gerar-pacote-contabil',44),('gerar-pacote-contador-v2',80),('gerar-remessa-safra',300),('ler-comprovante-pagamento',104),('nf-arquivos-retrofit',21),('nf-entrada-xml-anexar',25),('parse-fatura-frete-pdf',110),('processar-retorno-safra',208),('safra-cob',17),('safrapay-link',261),('shopify-pagamento-sync',103),('sync-qive-dfe',396)]:
  E.append(('edge',e,None,None,'alta','fora_rls',f'supabase/functions/{e}/index.ts:{l} (grava com service_role; JWT só para identificar o usuário e checar permissão)','Fora da RLS: nada quebra ao ligar.'+(' Lê via JWT só views/RPCs SECURITY DEFINER do contábil (fora do escopo).' if e=='gerar-pacote-contador-v2' else '')))
E+= [('funcao','registrar_historico_status','criar',None,'sem_tela','saida_b','gatilho em contas_pagar_receber; SECURITY INVOKER; INSERT INTO contas_pagar_historico','Qualquer edição de status de conta a pagar (telas de Pagar, Documentos pendentes, Comissões, Contratos, rotinas) grava aqui como o usuário. Proposta: tornar SECURITY DEFINER (search_path public) e travar o INSERT direto.'),
('funcao','fn_sync_despesa_cartao','ler','tela.fin_cadastros','alta','saida_a','gatilho trg_sync_despesa_cartao em fatura_cartao_lancamentos; SECURITY INVOKER; lê faturas_cartao','Quem edita lançamentos (Faturas de cartão) já está no mapa de leitura de faturas_cartao.'),
('funcao','fn_contas_pagar_rotina','ler','tela.fin_despesas','alta','saida_a','rpc em src/components/despesas/HojeTab.tsx:26; SECURITY INVOKER; lê faturas_cartao','A tela de Despesas entrou no mapa de leitura de faturas_cartao.'),
('funcao','processar_itau_pagamentos','ler',None,'sem_tela','saida_b','SECURITY INVOKER; lê faturas_cartao; sem chamada no front nem nas edges','Não usada hoje; se voltar, tornar SECURITY DEFINER com usuario_tem_acao.')]
rows+=E
q=lambda v:'NULL' if v is None else "'"+str(v).replace("'","''")+"'"
sql='INSERT INTO public.seguranca_mapa_proposta(tipo,objeto,acao,tela_slug,confianca,recomendacao,evidencia,observacao) VALUES\n'+',\n'.join('('+','.join(q(v) for v in row)+')' for row in rows)+';'
open('/tmp/seg/insert.sql','w').write(sql)
print(len(rows), collections.Counter(r[4] for r in rows), collections.Counter(r[5] for r in rows))
