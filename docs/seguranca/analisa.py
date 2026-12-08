import re, os, json, collections, sys
ROOT='/dev-server/src'
AREA=os.environ.get('SEG_AREA','pagamentos_financeiro')
WORK=os.environ.get('SEG_WORK','/tmp/seg')
TABS=set("""conta_cliente_alocacao contas_pagar_documentos contas_pagar_historico contas_pagar_itens evento_titulo extrato_importacoes fatura_cartao_lancamentos fatura_frete_lancamentos faturas_cartao faturas_frete importacao_fonte_conta planilha_fatura_vinculo regras_classificacao_extrato regras_pagamento_pedido regua_cobranca_acoes_log remessas_safra safra_motivos_rejeicao safra_ocorrencias_retorno safrapay_link_pagamento safrapay_liquidacao safrapay_venda shopify_pagamento_ref titulo_instrumento_log titulo_movimentacao_rateio xpm_cobranca xpm_fatura xpm_fatura_detalhe xpm_fatura_linha""".split())
BUCKETS=set("comprovantes-pagamento financeiro-docs faturas-cartao faturas-frete xpm-faturas ofx-stage pacotes-contador contabil comissao-documento-fiscal consignado-acertos documentos-despesa comprovantes-reembolso".split())
if AREA=='dados_pessoais':
  TABS=set('ged_documentos ged_pastas shopify_pedidos shopify_eventos_raw shopify_webhook_log tiktok_pedido wns_pedidos wns_linhas'.split())
  BUCKETS=set('ged contratos documentos'.split())
VM={}
for l in open(WORK+'/views.tsv'):
  v,_,b=l.rstrip('\n').split('\t'); VM.setdefault(v,set()).add(b)
files={}
for d,_,fs in os.walk(ROOT):
  for f in fs:
    if f.endswith(('.ts','.tsx')) and '.test.' not in f and '/test/' not in d+'/':
      p=os.path.join(d,f); files[p]=open(p,encoding='utf8').read()
def resolve(src,spec):
  if spec.startswith('@/'): base=os.path.join(ROOT,spec[2:])
  elif spec.startswith('.'): base=os.path.normpath(os.path.join(os.path.dirname(src),spec))
  else: return None
  for c in [base,base+'.ts',base+'.tsx',base+'/index.ts',base+'/index.tsx']:
    if c in files: return c
imp_re=re.compile(r'''(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']''')
rev=collections.defaultdict(set); fwd=collections.defaultdict(set)
for p,t in files.items():
  for m in imp_re.finditer(t):
    r=resolve(p,m.group(1))
    if r: rev[r].add(p); fwd[p].add(r)
APP=ROOT+'/App.tsx'; app=files[APP]
# map identifiers -> file in App
ident={}
for m in re.finditer(r'''const\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\(["']([^"']+)["']\)''',app): ident[m.group(1)]=resolve(APP,m.group(2))
for m in re.finditer(r'''import\s+(\w+)\s+from\s+["']([^"']+)["']''',app): ident.setdefault(m.group(1),resolve(APP,m.group(2)))
for m in re.finditer(r'''import\s*\{([^}]+)\}\s*from\s+["']([^"']+)["']''',app):
  for n in m.group(1).split(','):
    n=n.strip().split(' as ')[-1].strip()
    if n: ident.setdefault(n,resolve(APP,m.group(2)))
# routes: tokenise <Route ...> tags
nav=[l.rstrip('\n').split('\t') for l in open(WORK+'/nav.tsv')]
def slug_de(path):
  pth=re.sub(r':\w+','X',path); best=None
  for rota,slug,st,lab in nav:
    pat='^'+re.sub(r':\w+','[^/]+',re.escape(rota).replace('\\:',':'))
    r2='^'+re.sub(r':\w+','[^/]+',rota)
    if re.match(r2+'$',pth) or re.match(r2+'/',pth) or pth==rota or pth.startswith(rota+'/'):
      if not best or len(rota)>len(best[0]): best=(rota,slug,lab)
  return best
SKIP={'ProtectedRoute','RotaGate','Navigate','Suspense'}
route_of=collections.defaultdict(set)  # file -> set(path)
stack=[]; pos=0
for m in re.finditer(r'<Route\b((?:[^<>]|<[^>]*>)*?)(/?)>|</Route>',app,re.S):
  s=m.group(0)
  if s=='</Route>':
    if stack: stack.pop(); continue
  attrs=m.group(1); selfc=m.group(2)=='/'
  pm=re.search(r'path="([^"]+)"',attrs); idx='index' in attrs.split()
  parent=next((x for x in reversed(stack) if x),'' )
  path=None
  if pm:
    path=pm.group(1)
    if not path.startswith('/'): path=parent.rstrip('/')+'/'+path
  elif idx: path=parent
  em=re.search(r'element=\{(.*)\}',attrs,re.S)
  if em and path is not None:
    for c in re.findall(r'<([A-Z]\w*)',em.group(1)):
      if c not in SKIP and ident.get(c): route_of[ident[c]].add(path)
  if not selfc: stack.append(path)
def routes_for(f):
  seen={f}; q=[f]; out=set(); glob=False
  while q:
    x=q.pop()
    if x in route_of: out|=route_of[x]; continue
    if x==APP: glob=True; continue
    for y in rev[x]:
      if y not in seen: seen.add(y); q.append(y)
  return out,glob
def lineno(t,i): return t.count('\n',0,i)+1
uses=[]
for p,t in files.items():
  rel=p.replace('/dev-server/','')
  for m in re.finditer(r'''\.from\(\s*["'`]([\w-]+)["'`]\s*(?:as\s+\w+\s*)?\)''',t):
    name=m.group(1); pre=t[max(0,m.start()-40):m.start()]
    tail=t[m.end():m.end()+500]
    if 'storage' in pre.replace(' ','').replace('\n','')[-20:]:
      if name not in BUCKETS: continue
      verbs=set()
      for v in re.findall(r'^\s*\.(\w+)\(',tail[:120]) or re.findall(r'\.(upload|remove|createSignedUrls?|download|list|getPublicUrl|move|update|copy)\(',tail[:200])[:1]:
        verbs.add({'upload':'criar','update':'editar','move':'editar','copy':'criar','remove':'apagar'}.get(v,'ler'))
      if re.search(r'upsert\s*:\s*true',tail[:300]): verbs.add('editar')
      uses.append(('bucket',name,verbs or {'ler'},rel,lineno(t,m.start()),p))
    elif name in VM:
      for b in sorted(VM[name]): uses.append(('tabela',b,{'ler'},rel+'#via '+name,lineno(t,m.start()),p))
    elif name in TABS:
      chain=re.split(r';\n|\n\s*\n',tail)[0]
      verbs=set()
      for v in re.findall(r'\.(select|insert|upsert|update|delete)\(',chain):
        verbs.add({'select':'ler','insert':'criar','upsert':'criar','update':'editar','delete':'apagar'}[v])
        if v=='upsert': verbs.add('editar')
        if v in('insert','upsert','update','delete'): break
      if 'select' in chain and not verbs: verbs.add('ler')
      if verbs-{'ler'} and re.match(r'\s*\.(insert|update|upsert|delete)',chain) and '.select(' in chain: verbs.discard('ler') if chain.find('.select(')>chain.find('.') else None
      uses.append(('tabela',name,verbs or {'ler'},rel,lineno(t,m.start()),p))
# bucket via constants
for p,t in files.items():
  for m in re.finditer(r'''const\s+(\w+)\s*=\s*["']([\w-]+)["']''',t):
    if m.group(2) in BUCKETS:
      for u in re.finditer(r'storage\s*\.from\(\s*'+m.group(1)+r'\s*\)',t):
        tail=t[u.end():u.end()+200]; vs=set()
        for v in re.findall(r'\.(upload|remove|createSignedUrls?|download|list|getPublicUrl|move|update)\(',tail[:150])[:1]:
          vs.add({'upload':'criar','update':'editar','move':'editar','remove':'apagar'}.get(v,'ler'))
        uses.append(('bucket',m.group(2),vs or {'ler'},p.replace('/dev-server/',''),lineno(t,u.start()),p))
for p,t in files.items():
  for m in re.finditer(r'fn_contas_pagar_rotina',t):
    if AREA!='pagamentos_financeiro': continue
    if 'integrations/supabase' in p: continue
    uses.append(('tabela','faturas_cartao',{'ler'},p.replace('/dev-server/','')+'#via rpc fn_contas_pagar_rotina (SECURITY INVOKER)',lineno(t,m.start()),p)); break
if AREA=='dados_pessoais':
  # fn_lista is SECURITY INVOKER in the inspected database. Nested selects
  # also require SELECT on the embedded base relation.
  for p,t in files.items():
    if '/integrations/supabase/' in p: continue
    for m in re.finditer(r'''relacao\s*:\s*["'](\w+)["']''',t):
      for b in VM.get(m.group(1),set()):
        uses.append(('tabela',b,{'ler'},p.replace('/dev-server/','')+'#via fn_lista → '+m.group(1),lineno(t,m.start()),p))
    for m in re.finditer(r'ged_pastas!inner',t):
      uses.append(('tabela','ged_pastas',{'ler'},p.replace('/dev-server/','')+'#embedded select ged_pastas!inner',lineno(t,m.start()),p))
    for m in re.finditer(r'''\.rpc\(["']fn_b2c_fila_sinal["']''',t):
      uses.append(('tabela','shopify_pedidos',{'ler'},p.replace('/dev-server/','')+'#via fn_b2c_fila_sinal SECURITY INVOKER',lineno(t,m.start()),p))
rows=[]
for tipo,obj,verbs,rel,ln,p in uses:
  rts,glob=routes_for(p)
  telas={}
  for r in sorted(rts):
    s=slug_de(r)
    telas.setdefault(s[1] if s and s[1] else None,[]).append((r,s[2] if s else None))
  for v in sorted(verbs):
    rows.append(dict(tipo=tipo,objeto=obj,acao=v,arquivo=(rel.split('#')[0]+f':{ln}'+(' ('+rel.split('#')[1]+')' if '#' in rel else '')),telas={k:[x[0] for x in vv] for k,vv in telas.items()},glob=glob and not rts))
json.dump(rows,open(WORK+'/usos.json','w'),indent=1,ensure_ascii=False)
print(len(uses),len(rows))
