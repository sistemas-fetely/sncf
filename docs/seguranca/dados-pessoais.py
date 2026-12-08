"""Generate reviewed staging proposals, never the live access map.

Run analisa.py with SEG_AREA=dados_pessoais and SEG_WORK pointing to the
directory containing live nav.tsv and invoker-only transitive views.tsv.
Then run this script with that directory as its argument.
"""
import collections
import json
from pathlib import Path
import sys

TABLES = 'ged_documentos ged_pastas shopify_pedidos shopify_eventos_raw shopify_webhook_log tiktok_pedido wns_pedidos wns_linhas'.split()
BUCKETS = 'ged contratos documentos'.split()
ACTIONS = ['ler', 'criar', 'editar', 'apagar']


def proposals(uses):
    grouped = {}

    def add(tipo, objeto, acao, tela, conf, rec, evidence, note=None):
        key = (tipo, objeto, acao, tela)
        row = grouped.setdefault(key, dict(area='dados_pessoais', tipo=tipo, objeto=objeto, acao=acao,
            tela_slug=tela, confianca=conf, recomendacao=rec, evidencia=[], observacao=note))
        row['evidencia'].append(evidence)
        if conf == 'alta':
            row['confianca'] = conf

    for use in uses:
        evidence = use['arquivo']
        telas = use['telas']
        # Prefetch imports are not callers. PastaDetalhe is rendered only by GED.
        if evidence.startswith('src/components/ged/PastaDetalhe.tsx:'):
            telas = {'tela.ti_ged': ['/ti/ged']}
        # Review actual gated tabs rather than granting through their page shell.
        if evidence.startswith('src/pages/vendas/xpm/OperacaoXpm.tsx:'):
            telas = {'tela.wms_operacao': ['/vendas/xpm?aba=operacao']}
        elif '/vendas/xpm/' in evidence:
            telas = {'tela.wms_expedicoes': ['/vendas/xpm?aba=expedicoes']}
        if 'tela.b2c_casa' in telas:
            telas = {**{k: v for k, v in telas.items() if k != 'tela.b2c_casa'},
                     'tela.b2c': ['/vendas/shopify?aba=fila'], 'tela.dash_b2c': ['/vendas/shopify?aba=dash']}
        if not telas:
            telas = {None: []}
        conf = 'alta' if len(telas) == 1 and next(iter(telas)) not in ('null', None) else 'baixa'
        for tela, routes in telas.items():
            tela = None if tela == 'null' else tela
            rec = 'mapear'
            note = 'Quem vê (pode_ver) lê/grava; proposta não concede acesso. Validar escopo por pasta antes de ligar.'
            if use['objeto'] in ('ged_documentos', 'ged_pastas') and use['acao'] in ('editar', 'apagar'):
                rec = 'ja_travado'
                note = "Manter usuario_tem_acao('acao.ged_gerir'); não substituir por pode_ver."
            elif tela is None:
                rec = 'saida_b'
                note = 'Sem tela consumidora confirmada: não habilitar acesso por inferência.'
            elif use['objeto'] in ('shopify_pedidos', 'wns_pedidos'):
                note = 'Dependência invoker não significa necessidade do bruto pessoal. Antes de ligar: leitura minimizada/escopada para telas de estoque/indicadores; não manter ALL true.'
            add(use['tipo'], use['objeto'], use['acao'], tela, conf if tela else 'sem_tela', rec,
                evidence + ' → ' + ', '.join(routes), note)

    # The bureau edge forwards the user's JWT and downloads from a dynamic
    # bucket whose default is ged; this is not visible to the literal scanner.
    add('bucket', 'ged', 'ler', 'tela.credito', 'alta', 'mapear',
        'supabase/functions/parse-bureau-pdf/index.ts:96-100,113,140-142; src/hooks/credito/useUploadBureauPDF.ts:44',
        'JWT do usuário; vincular caminho à análise/pasta autorizada; não liberar buckets arbitrários.')
    # Complete the action matrix without inventing callers or grants.
    for tipo, objects in [('tabela', TABLES), ('bucket', BUCKETS)]:
        for objeto in objects:
            for acao in ACTIONS:
                if any(k[:3] == (tipo, objeto, acao) for k in grouped):
                    continue
                rec = 'so_servico'
                note = 'Sem uso direto no cliente; propor fechar a operação direta a authenticated, sem mudar nada nesta rodada.'
                if objeto in ('contratos', 'documentos', 'wns_pedidos', 'wns_linhas'):
                    rec = 'saida_b'
                    note = 'Sem caller atual confirmado; identificar produtor/consumidor legado antes de ligar. Não afirmar escrita só service_role.'
                if objeto in ('ged_documentos', 'ged_pastas') and acao in ('editar', 'apagar'):
                    rec = 'ja_travado'
                    note = "Manter usuario_tem_acao('acao.ged_gerir')."
                add(tipo, objeto, acao, None, 'sem_tela', rec, 'Varredura src + supabase/functions + dependências invoker vivas: sem uso direto desta ação.', note)

    def routine(tipo, objeto, acao, tela, conf, rec, evidence, note):
        add(tipo, objeto, acao, tela, conf, rec, evidence, note)

    routine('edge', 'shopify-webhook', None, None, 'alta', 'fora_rls',
        'supabase/functions/shopify-webhook/index.ts:103-107,468,558-561,627-635,657-663',
        'service_role: upsert shopify_pedidos; INSERT/UPDATE shopify_eventos_raw; INSERT shopify_webhook_log. Fechar escrita direta a authenticated; manter rotina.')
    routine('edge', 'shopify-pagamento-sync', 'criar', None, 'alta', 'fora_rls',
        'supabase/functions/shopify-pagamento-sync/index.ts:27-30,101-115',
        'service_role grava shopify_webhook_log; JWT apenas autentica/autoriza, não é a chave da gravação.')
    for edge, line in [('shopify-cancelar-pedido', 71), ('shopify-fulfillment-push', 261), ('enviar-pedido-bling-b2c', 1314)]:
        routine('edge', edge, 'ler', None, 'alta', 'fora_rls', f'supabase/functions/{edge}/index.ts:{line}',
            'Lê shopify_pedidos com service_role; não depende da RLS do usuário.')
    routine('edge', 'gerar-contrato-de-pasta', 'ler', 'tela.ti_ged', 'alta', 'saida_a',
        'supabase/functions/gerar-contrato-de-pasta/index.ts:24-28,48,62; src/components/ged/PastaDetalhe.tsx:266',
        'JWT lê ged_pastas/ged_documentos. Manter cliente JWT e aplicar escopo da pasta; não trocar por service_role sem guarda.')
    routine('edge', 'gerar-contrato-de-pasta', 'ler', 'tela.fin_contratos', 'alta', 'saida_a',
        'src/pages/administrativo/Contratos.tsx:1089,1114; supabase/functions/gerar-contrato-de-pasta/index.ts:48,62',
        'JWT do usuário; telas de Contratos/GED precisam ler só a pasta autorizada.')
    routine('edge', 'parse-bureau-pdf', 'ler', 'tela.credito', 'alta', 'saida_a',
        'supabase/functions/parse-bureau-pdf/index.ts:96-100,113,140-142',
        'JWT baixa arquivo; bucket dinâmico, default ged. Exigir arquivo vinculado à análise e pasta autorizada.')
    routine('funcao', 'fn_tiktok_importar_pedidos', 'criar', 'tela.pedidos_marketplace', 'alta', 'saida_b',
        'Definição viva SECURITY DEFINER; src/pages/vendas/marketplace/ImportarTikTokDialog.tsx:74-99; tiktokImportacao.ts:68',
        'RPC chamada com JWT, grava tiktok_pedido por privilégios do dono. EXECUTE authenticated; função só checa hash/dedup, não a permissão. Propor guarda server-side correspondente à importação; fechar CRUD direto sem quebrar RPC.')
    for name, actions in [('fn_wns_consolidar', ['criar', 'editar', 'apagar']), ('fn_wns_vincular_pedidos', ['editar']),
                          ('fn_wns_limpar_zumbis', ['apagar']), ('fn_wns_truncar_linhas', ['apagar'])]:
        for action in actions:
            routine('funcao', name, action, None, 'sem_tela', 'saida_b',
                f'Definição viva public.{name}: SECURITY DEFINER; proacl EXECUTE authenticated/service_role; sem caller em src/edges.',
                'WNS legado: callable com JWT e sem guarda de permissão no corpo. Não presumir service_role. Antes de fechar: identificar integração; restringir EXECUTE a serviço ou adicionar guarda nominal. Não executar limpeza/consolidação nesta auditoria.')
    routine('funcao', 'fn_b2c_fila_sinal', 'ler', 'tela.b2c', 'alta', 'saida_a',
        'src/hooks/vendas/useB2c.ts:383; definição viva SECURITY INVOKER lê shopify_pedidos',
        'Incluir leitura na aba Fila; o sinal não precisa expor dados pessoais.')
    routine('funcao', 'fn_trg_pedido_coerencia', 'ler', None, 'sem_tela', 'saida_b',
        'Definição viva SECURITY INVOKER; trg_pedido_coerencia em pedidos; SELECT shopify_pedidos para SHP-%',
        'Ao ligar, escrita em pedidos sob JWT também pode exigir leitura do bruto. Propor helper protegido que retorne só desconto/diagnóstico, sem abrir bruto a toda tela que escreve pedidos.')
    routine('funcao', 'fn_ged_pasta_check_no_loop', 'ler', 'tela.ti_ged', 'alta', 'saida_a',
        'Definição viva SECURITY INVOKER; trg_ged_pasta_check_no_loop em ged_pastas',
        'Lê parent_id de ancestrais: verificar herança e não permitir que RLS invisível interrompa a checagem de ciclos.')
    for name in ['registrar_documento_intake', 'marcar_documento_classificado', 'resolver_parceiro_do_documento',
                 'resolver_parceiro_em_lote', 'rotear_documento_para_boleto', 'vincular_documento_polimorfico']:
        routine('funcao', name, None, None, 'sem_tela', 'saida_b',
            f'Definição viva public.{name}: SECURITY DEFINER, lê/grava ged_documentos; nenhum caller nominal em src/edges.',
            'Revisar EXECUTE e aplicar mesma guarda por pasta em toda RPC definidora acessível ao usuário; RLS sozinha não protege esse caminho.')
    for name in ['fn_cpr_doc_para_ged', 'fn_pedido_doc_para_ged', 'fn_nf_stage_criar_documento_e_match', 'fn_criar_pasta_para_parceiro']:
        routine('funcao', name, 'criar', None, 'alta', 'fora_rls',
            f'Definição viva public.{name}: gatilho SECURITY DEFINER que cria registro GED.',
            'Escrita interna com privilégios do dono, não JWT direto nem service_role. Preservar automação e classificação/escopo do vínculo criado.')
    return [dict(r, evidencia='; '.join(sorted(set(r['evidencia'])))) for r in grouped.values()]


def sql(rows):
    q = lambda v: 'NULL' if v is None else "'" + str(v).replace("'", "''") + "'"
    columns = ['area', 'tipo', 'objeto', 'acao', 'tela_slug', 'confianca', 'recomendacao', 'evidencia', 'observacao']
    values = ',\n'.join('(' + ','.join(q(r[c]) for c in columns) + ')' for r in rows)
    return """-- SOMENTE PROPOSTAS: não altera mapas vivos, grants ou políticas.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '25s';
INSERT INTO public.seguranca_mapa_proposta(""" + ','.join(columns) + ')\nSELECT v.* FROM (VALUES\n' + values + ') AS v(' + ','.join(columns) + """ )
WHERE NOT EXISTS (
 SELECT 1 FROM public.seguranca_mapa_proposta p
 WHERE p.area=v.area AND p.tipo=v.tipo AND p.objeto=v.objeto
 AND p.acao IS NOT DISTINCT FROM v.acao AND p.tela_slug IS NOT DISTINCT FROM v.tela_slug
);
COMMIT;
"""


if __name__ == '__main__':
    work = Path(sys.argv[1])
    rows = proposals(json.loads((work / 'usos.json').read_text()))
    (work / 'propostas.json').write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    (work / 'proposta.sql').write_text(sql(rows))
    print(len(rows), dict(collections.Counter(r['recomendacao'] for r in rows)), dict(collections.Counter(r['confianca'] for r in rows)))