# Segurança Fase 2 — Dados Pessoais

Estado: proposta registrada em 08/12/2026 UTC, decisão do Flávio de 07/12/2026. **Nada ligado e nada publicado.**

## Resultado

121 linhas em `seguranca_mapa_proposta`, todas `area='dados_pessoais'`, sem decisão/revisão preenchida. Identidade por tipo × objeto × ação × tela; funções/edges podem ter ação nula, como na Fase 1.

| Recomendação | Linhas |
|---|---:|
| `fora_rls` | 9 |
| `ja_travado` | 4 |
| `mapear` | 57 |
| `saida_a` | 5 |
| `saida_b` | 32 |
| `so_servico` | 14 |

`mapear`: candidato a mapa, nunca concessão. `ja_travado`: preservar guarda existente. `so_servico`: propor fechar operação direta de authenticated (não significa que toda RPC roda como service_role). `fora_rls`: rotina lê/grava com service_role ou gatilho definidor, sem depender da RLS do cliente. `saida_a`: incluir leitura exigida pelo JWT/invoker, após escopo. `saida_b`: precisa resolver caminho/guarda antes da ativação.

Confiança: 64 alta, 11 baixa, 46 sem_tela. A confiança identifica a ligação de código/rota; não aprova acesso a todos os dados pessoais.

## Método e cobertura

- Leitura das políticas, schema, funções vivas, ACLs e dependências `pg_depend`/`pg_rewrite`, sem executar rotinas operacionais.
- Fechamento transitivo somente pelas views `security_invoker=true`; view definidora/materializada interrompe a necessidade de SELECT na base para aquele leitor.
- Analisador de imports/rotas e chamadas diretas, nested select `ged_pastas!inner`, `relacao:` por `fn_lista` (SECURITY INVOKER), e `fn_b2c_fila_sinal` (SECURITY INVOKER).
- Ajustes revisados: prefetch de PastaDetalhe não transforma TI Dashboard/admin em usuários GED; abas Fila/Dash B2C e abas XPM usam slugs próprios, não só casca.
- Nenhum consumo de buckets `contratos`/`documentos` nem escrita direta WNS foi localizado no código atual. Ausência no repo não prova ausência de integração externa.
- Os registros incluem a evidência completa, sem truncar a lista de arquivos. JSON e SQL de staging estão nesta pasta; o SQL só insere propostas idempotentes, preservando decisões existentes.

## GED: escopo por pasta faz sentido, mas ainda não é confiável

### Estado confirmado

`ged_pastas` já tem `area_id` → `ged_areas`, `parceiro_id`, `parent_id`, `tipo` e `responsavel_id`. **Não tem pessoa_id nem categoria de sujeito explícita.** `tipo` é natureza contratual (`aluguel`, `saas`, `servico`, `compra`, `evento`, `outro`), não pessoa/cliente/fornecedor. `ged_areas` possui Colaborador CLT, Colaborador PJ, Parceiro, Contrato e Outros; porém **as 3.142 pastas atuais estão em Parceiro**, todas com parceiro_id, tipo nulo e sem parent_id. `parceiros_comerciais.tipo`/`tipos` podem ajudar a classificar cliente/fornecedor; `tipo_pessoa` só distingue natureza PF/PJ, não vínculo de colaborador.

Tabelas GED: SELECT/INSERT true para authenticated; UPDATE/DELETE usam `usuario_tem_acao('acao.ged_gerir')` e ficam como estão. Os buckets são privados, mas as políticas atuais só checam bucket_id: ged tem 7, contratos 3, documentos 2. Privado não significa isolamento entre usuários autenticados.

Arquivos: ged 294, contratos 11, documentos 1. Correspondência exata `ged_documentos.storage_path = storage.objects.name`: 198 no ged, zero nos outros dois. Os 96 restantes do ged **não foram chamados de órfãos**: podem estar ligados por crédito/outro registro ou por caminho diferente; precisam resolver o vínculo antes de aplicar guarda.

### Proposta mínima, sem aplicar nesta rodada

1. Reutilizar `area_id` para CLT/PJ e criar/revisar classes Cliente/Fornecedor na dimensão, se aprovadas; classificar com vínculos reais, nunca nome da pasta. Não usar `tipo` contratual como autorização. Quando pasta de pessoa não puder ser vinculada à pessoa por relações existentes, adicionar um vínculo explícito `pessoa_id` (a coluna não existe hoje).
2. Relação de classe/área → telas autorizadas usando `vw_concessao_viva.pode_ver`: Cliente via tela de crédito/cliente conforme escopo de cliente; CLT/PJ só RH autorizado + super_admin; Fornecedor só telas administrativas/contratuais aprovadas. Acesso ao GED/TI, por si só, não libera pastas de pessoal.
3. Um resolvedor server-side de pasta/sujeito compartilhado por metadados, documentos, arquivos e RPCs definidoras. Herança por `parent_id` só explicitamente, sem ampliar a classe sensível; documento usa a pasta efetiva. Não misturar pode_ver com criar/editar/apagar: a guarda atual acao.ged_gerir continua para alterações/exclusões de metadados.
4. Resolver `(bucket, caminho)` ao sujeito autorizado antes de leitura/download/listagem/URL assinada e escrita; pode reutilizar os vínculos existentes de GED/crédito/contratos, mas arquivos sem vínculo confiável precisam de registro canônico de escopo. Não confiar só no prefixo nem em pasta_id fornecido pelo cliente. Para upload antes do INSERT do documento, resolver autorização pela pasta/analise e caminho autorizado, evitando dependência circular.
5. Documento sem pasta ou classificação desconhecida: privado ao intake/criador autorizado até classificação; não abrir para todo usuário da tela. Proposta de bloqueio por escopo é separada da guarda atual UPDATE/DELETE.

## Escritores das tabelas brutas

| Objeto | Rotina/caminho | Chave efetiva | Recomendação |
|---|---|---|---|
| shopify_pedidos | shopify-webhook upsert | service_role | Fechar escrita direta; manter webhook. |
| shopify_pedidos | useImportarCsvShopify upsert | JWT do usuário | Hook/dialog sem consumidor de rota atual; não afirmar só serviço. Retirar escrita direta ao desativar legado ou RPC protegida se reativado. |
| shopify_eventos_raw | shopify-webhook INSERT e UPDATE processado_em | service_role | Fechar escrita direta a authenticated. |
| shopify_webhook_log | shopify-webhook e shopify-pagamento-sync INSERT | service_role | Fechar escrita direta a authenticated. |
| tiktok_pedido | fn_tiktok_importar_pedidos INSERT/upsert | RPC chamada com JWT, SECURITY DEFINER | Fechar CRUD direto; manter importação via RPC com guarda de permissão no servidor (hoje só valida hash/dedup). Não chamar isto de service_role. |
| wns_pedidos | fn_wns_consolidar INSERT/upsert e DELETE órfãos; fn_wns_vincular_pedidos UPDATE | SECURITY DEFINER, EXECUTE authenticated/service_role | Sem caller confirmado; identificar produtor/legado e restringir RPC/EXECUTE ou proteger por ação. |
| wns_linhas | fn_wns_limpar_zumbis DELETE; fn_wns_truncar_linhas TRUNCATE | SECURITY DEFINER, EXECUTE authenticated/service_role | Sem escritor INSERT localizado. Identificar integração antes de fechar; não executar essas funções na auditoria. |

Nenhum INSERT WNS foi inventado a partir de suas funções de limpeza. `fn_xpm_proximo_codigo_expedicao` só menciona `fn_wns_vincular_pedidos` em comentário, não chama a rotina.

Shopify possui muitas dependências em estoque, pedidos, rentabilidade e contabilidade. As linhas de leitura por views estão propostas, mas ampliar SELECT do bruto para todas essas telas expõe dados pessoais. Antes de ligar, separar leitura minimizada/escopada ou helper seguro para os indicadores; **não recomendar manter ALL true porque a tabela é compartilhada**.

## Exceções (agrupadas, uma linha por objeto/caminho)

- Baixa — shopify_pedidos: leitura compartilhada em Simples Remessa, Cliente, Novo VD, Fila/Dash B2C e Parceiros; revisar slugs/escopo e minimizar dados brutos.
- Baixa — ged_pastas/ged_documentos: Parceiros e Pagar compartilham o formulário; acesso apenas à pasta pertinente, nunca RH por acesso genérico.
- Baixa — wns_pedidos: rentabilidade sob casca Pedidos; revisar aba consumidora e leitura minimizada.
- Sem_tela — shopify_pedidos criar/editar: importador CSV JWT sem consumidor atual; desativar escrita direta ou reativar só por RPC protegida.
- Sem_tela — shopify_pedidos ler: FichaProduto/Expedição SP sem tela_slug na navegação; resolver slug canônico, não inventar concessão.
- Sem_tela — shopify_pedidos apagar + shopify_eventos_raw/shopify_webhook_log CRUD: fechar acesso direto; rotinas Shopify usam service_role.
- Sem_tela — tiktok_pedido CRUD: fechar operações diretas; importação JWT por RPC definidora exige guarda server-side.
- Sem_tela — wns_pedidos escrita/wns_linhas CRUD: producer atual desconhecido; não classificar só serviço até confirmar integração.
- Sem_tela — ged_pastas editar: manter acao.ged_gerir; ausência de chamada direta não autoriza relaxar política.
- Sem_tela — ged editar no storage: nenhum uso confirmado; propor só rotina protegida, separado de upload/remoção hoje usados.
- Sem_tela — buckets contratos/documentos: 12 arquivos sem vínculo exato no GED nem caller atual; identificar sujeito/caminho antes de fechar.
- JWT — gerar-contrato-de-pasta: leitura de pastas/documentos em GED/Contratos; manter JWT com guarda por pasta.
- JWT — parse-bureau-pdf: download do bucket dinâmico (default ged); validar análise, arquivo e escopo, sem liberar bucket arbitrário.
- JWT/RPC — fn_tiktok_importar_pedidos: validar permissão no servidor, não só temNivel(4) no front.
- Sem_tela/JWT possível — fn_wns_consolidar/vincular_pedidos/limpar_zumbis/truncar_linhas: EXECUTE authenticated sem guarda; revisar porta de chamada antes de ativar.
- Sem_tela — registrar_documento_intake/marcar_documento_classificado/resolver_parceiro_do_documento/resolver_parceiro_em_lote/rotear_documento_para_boleto/vincular_documento_polimorfico: definidoras sem caller nominal atual; aplicar mesma guarda por pasta às RPCs expostas.
- INVOKER — fn_b2c_fila_sinal: incluir leitura da Fila, retornando só sinal agregado.
- INVOKER/sem_tela — fn_trg_pedido_coerencia: edição de pedido SHP lê desconto em shopify_pedidos; isolar leitura do diagnóstico antes de travar bruto.
- INVOKER — fn_ged_pasta_check_no_loop: guarda da hierarquia lê ancestrais; preservar checagem de ciclos sob novo escopo.

## Provas executadas

- 5 testes do gerador: cobertura dos 8 objetos de tabela × 4 ações e 3 buckets × 4 ações; chaves únicas; preservar guarda GED; não inventar WNS só service_role; SQL apenas staging/idempotente; prefetch não concede TI Dashboard.
- Primeiro INSERT: 121 linhas. Repetição: 0 linhas. Consulta do banco conferiu exatamente todas as 121 propostas geradas (incluindo evidência/observação).
- Mapas vivos antes/depois: leitura 266 (`08f8aef244b94d997da8af4b6a5766d4`), escrita 32 (`3eec5687899f34e469686474df53cdd1`), storage 50 (`13fba672ceb0051150bb45c1652fe8f8`), hashes idênticos.
- Políticas do escopo + storage: hash idêntico `14bfc0fe152855e609c5c201e33b4694`.
- Nenhuma política, concessão, rotina, tela, arquivo de cliente ou schema operacional modificado; sem deploy/publicação e sem ler conteúdo de documentos ou payloads pessoais.
- Limite: não exercitei operação de usuário após travar, pois nada foi ligado. Integrações externas/consumidores legados sem código aqui não são confirmáveis nesta auditoria.

## Linhas registradas

| Tipo | Objeto | Ação | Tela | Confiança | Recomendação |
|---|---|---|---|---|---|
| tabela | shopify_pedidos | ler | tela.conciliacao_cadastro | alta | mapear |
| tabela | shopify_pedidos | ler | tela.estoque_destinos | alta | mapear |
| tabela | shopify_pedidos | ler | tela.kits_produto | alta | mapear |
| tabela | shopify_pedidos | ler | tela.devolucoes | alta | mapear |
| tabela | shopify_pedidos | ler | tela.central_estoque | alta | mapear |
| tabela | shopify_pedidos | ler | tela.estoque | alta | mapear |
| tabela | shopify_pedidos | ler | tela.estoque_consulta | alta | mapear |
| tabela | shopify_pedidos | ler | tela.simples_remessa | baixa | mapear |
| tabela | shopify_pedidos | ler | tela.transferencias_internas | alta | mapear |
| tabela | shopify_pedidos | ler | tela.fin_receber | alta | mapear |
| tabela | ged_pastas | ler | tela.parceiros | baixa | mapear |
| tabela | ged_pastas | ler | tela.fin_pagar | baixa | mapear |
| tabela | ged_documentos | ler | tela.parceiros | baixa | mapear |
| tabela | ged_documentos | ler | tela.fin_pagar | baixa | mapear |
| tabela | ged_documentos | ler | tela.ti_ged | alta | mapear |
| bucket | ged | criar | tela.ti_ged | alta | mapear |
| tabela | ged_documentos | criar | tela.ti_ged | alta | mapear |
| bucket | ged | apagar | tela.ti_ged | alta | mapear |
| tabela | ged_documentos | apagar | tela.ti_ged | alta | ja_travado |
| bucket | ged | ler | tela.ti_ged | alta | mapear |
| tabela | ged_documentos | editar | tela.ti_ged | alta | ja_travado |
| tabela | shopify_pedidos | ler | tela.logistica | alta | mapear |
| tabela | wns_pedidos | ler | tela.logistica | alta | mapear |
| tabela | shopify_pedidos | ler | tela.pedidos_casa | alta | mapear |
| tabela | shopify_pedidos | ler | tela.venda_direta_gestao | alta | mapear |
| tabela | shopify_pedidos | ler | tela.cliente | baixa | mapear |
| tabela | shopify_pedidos | ler | tela.venda_direta_novo | baixa | mapear |
| tabela | shopify_pedidos | ler | tela.fin_resultado | alta | mapear |
| tabela | wns_pedidos | ler | tela.fin_resultado | alta | mapear |
| bucket | ged | apagar | tela.credito | alta | mapear |
| bucket | ged | criar | tela.credito | alta | mapear |
| tabela | ged_pastas | ler | tela.credito | alta | mapear |
| tabela | ged_pastas | criar | tela.credito | alta | mapear |
| tabela | ged_documentos | criar | tela.credito | alta | mapear |
| tabela | shopify_pedidos | ler | tela.fin_faturamento | alta | mapear |
| tabela | wns_pedidos | ler | tela.fin_faturamento | alta | mapear |
| tabela | wns_pedidos | ler | tela.pedidos_casa | baixa | mapear |
| tabela | shopify_pedidos | criar | — | sem_tela | saida_b |
| tabela | shopify_pedidos | editar | — | sem_tela | saida_b |
| tabela | shopify_pedidos | ler | tela.b2c | baixa | mapear |
| tabela | shopify_pedidos | ler | tela.dash_b2c | baixa | mapear |
| tabela | shopify_pedidos | ler | tela.bling | alta | mapear |
| tabela | wns_pedidos | ler | tela.bling | alta | mapear |
| bucket | ged | ler | tela.credito | alta | mapear |
| tabela | shopify_pedidos | ler | tela.mesa_produto | alta | mapear |
| tabela | shopify_pedidos | ler | — | sem_tela | saida_b |
| tabela | ged_documentos | ler | tela.fin_contratos | alta | mapear |
| tabela | ged_pastas | ler | tela.fin_contratos | alta | mapear |
| tabela | ged_pastas | criar | tela.fin_contratos | alta | mapear |
| bucket | ged | criar | tela.fin_contratos | alta | mapear |
| tabela | ged_documentos | criar | tela.fin_contratos | alta | mapear |
| tabela | ged_pastas | ler | tela.ti_ged | alta | mapear |
| tabela | ged_pastas | apagar | tela.ti_ged | alta | ja_travado |
| tabela | ged_pastas | criar | tela.ti_ged | alta | mapear |
| tabela | ged_pastas | ler | tela.fin_nfs_stage | alta | mapear |
| tabela | shopify_pedidos | ler | tela.produto | alta | mapear |
| tabela | shopify_pedidos | ler | tela.fin_cont_pacote | alta | mapear |
| tabela | wns_pedidos | ler | tela.fin_cont_pacote | alta | mapear |
| tabela | shopify_pedidos | ler | tela.estoque_entradas | alta | mapear |
| tabela | shopify_pedidos | ler | tela.wms_expedicoes | alta | mapear |
| tabela | shopify_pedidos | ler | tela.parceiros | baixa | mapear |
| tabela | wns_pedidos | ler | tela.fin_receber | alta | mapear |
| tabela | shopify_pedidos | ler | tela.wms_operacao | alta | mapear |
| tabela | ged_pastas | editar | — | sem_tela | ja_travado |
| tabela | shopify_pedidos | apagar | — | sem_tela | so_servico |
| tabela | shopify_eventos_raw | ler | — | sem_tela | so_servico |
| tabela | shopify_eventos_raw | criar | — | sem_tela | so_servico |
| tabela | shopify_eventos_raw | editar | — | sem_tela | so_servico |
| tabela | shopify_eventos_raw | apagar | — | sem_tela | so_servico |
| tabela | shopify_webhook_log | ler | — | sem_tela | so_servico |
| tabela | shopify_webhook_log | criar | — | sem_tela | so_servico |
| tabela | shopify_webhook_log | editar | — | sem_tela | so_servico |
| tabela | shopify_webhook_log | apagar | — | sem_tela | so_servico |
| tabela | tiktok_pedido | ler | — | sem_tela | so_servico |
| tabela | tiktok_pedido | criar | — | sem_tela | so_servico |
| tabela | tiktok_pedido | editar | — | sem_tela | so_servico |
| tabela | tiktok_pedido | apagar | — | sem_tela | so_servico |
| tabela | wns_pedidos | criar | — | sem_tela | saida_b |
| tabela | wns_pedidos | editar | — | sem_tela | saida_b |
| tabela | wns_pedidos | apagar | — | sem_tela | saida_b |
| tabela | wns_linhas | ler | — | sem_tela | saida_b |
| tabela | wns_linhas | criar | — | sem_tela | saida_b |
| tabela | wns_linhas | editar | — | sem_tela | saida_b |
| tabela | wns_linhas | apagar | — | sem_tela | saida_b |
| bucket | ged | editar | — | sem_tela | so_servico |
| bucket | contratos | ler | — | sem_tela | saida_b |
| bucket | contratos | criar | — | sem_tela | saida_b |
| bucket | contratos | editar | — | sem_tela | saida_b |
| bucket | contratos | apagar | — | sem_tela | saida_b |
| bucket | documentos | ler | — | sem_tela | saida_b |
| bucket | documentos | criar | — | sem_tela | saida_b |
| bucket | documentos | editar | — | sem_tela | saida_b |
| bucket | documentos | apagar | — | sem_tela | saida_b |
| edge | shopify-webhook | — | — | alta | fora_rls |
| edge | shopify-pagamento-sync | criar | — | alta | fora_rls |
| edge | shopify-cancelar-pedido | ler | — | alta | fora_rls |
| edge | shopify-fulfillment-push | ler | — | alta | fora_rls |
| edge | enviar-pedido-bling-b2c | ler | — | alta | fora_rls |
| edge | gerar-contrato-de-pasta | ler | tela.ti_ged | alta | saida_a |
| edge | gerar-contrato-de-pasta | ler | tela.fin_contratos | alta | saida_a |
| edge | parse-bureau-pdf | ler | tela.credito | alta | saida_a |
| funcao | fn_tiktok_importar_pedidos | criar | tela.pedidos_marketplace | alta | saida_b |
| funcao | fn_wns_consolidar | criar | — | sem_tela | saida_b |
| funcao | fn_wns_consolidar | editar | — | sem_tela | saida_b |
| funcao | fn_wns_consolidar | apagar | — | sem_tela | saida_b |
| funcao | fn_wns_vincular_pedidos | editar | — | sem_tela | saida_b |
| funcao | fn_wns_limpar_zumbis | apagar | — | sem_tela | saida_b |
| funcao | fn_wns_truncar_linhas | apagar | — | sem_tela | saida_b |
| funcao | fn_b2c_fila_sinal | ler | tela.b2c | alta | saida_a |
| funcao | fn_trg_pedido_coerencia | ler | — | sem_tela | saida_b |
| funcao | fn_ged_pasta_check_no_loop | ler | tela.ti_ged | alta | saida_a |
| funcao | registrar_documento_intake | — | — | sem_tela | saida_b |
| funcao | marcar_documento_classificado | — | — | sem_tela | saida_b |
| funcao | resolver_parceiro_do_documento | — | — | sem_tela | saida_b |
| funcao | resolver_parceiro_em_lote | — | — | sem_tela | saida_b |
| funcao | rotear_documento_para_boleto | — | — | sem_tela | saida_b |
| funcao | vincular_documento_polimorfico | — | — | sem_tela | saida_b |
| funcao | fn_cpr_doc_para_ged | criar | — | alta | fora_rls |
| funcao | fn_pedido_doc_para_ged | criar | — | alta | fora_rls |
| funcao | fn_nf_stage_criar_documento_e_match | criar | — | alta | fora_rls |
| funcao | fn_criar_pasta_para_parceiro | criar | — | alta | fora_rls |
