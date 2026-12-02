# Rastreio vigente global

Migrações `0153_rastreio_vigente_global.sql` e `0154_rastreio_vigente_portas_operacionais.sql`.

## Regra única

`vw_pedido_rastreio_vigente` conserva todas as linhas operacionais elegíveis. Em pedidos com devolução de desfecho `reenvio` e data preenchida, somente `criado_em > max(reenvio_em)` é vigente. Sem reenvio, a seleção anterior permanece, inclusive múltiplos volumes/splits. A ligação também considera `shopify_pedido_id` e o espelho Shopify.

`fn_pedido_reenvio_em` encontra a fronteira; `fn_pedido_rastreio_eh_vigente` é o predicado compartilhado pela view e pelos gatilhos. A view preserva o escopo da tabela com `security_invoker=true`, sem acesso anônimo novo.

## Consumidores alterados

### Aplicação — seis leituras em cinco arquivos

- `src/hooks/pedidos/useRastreioPedido.ts`: detalhe do pedido.
- `src/pages/logistica/expedicao-sp/useMesaSp.ts`: `useEtiquetasSncfColeta`, etiqueta operacional da Mesa.
- `supabase/functions/bling-rastreio-sync/index.ts`: somente rastreio vigente impede buscar um código novo.
- `supabase/functions/correios-rastreio-sync/index.ts`: lote automático dos não entregues.
- `supabase/functions/shopify-fulfillment-push/index.ts`: candidatos Correios e proteção contra sobrescrever outro fulfillment/split. Removida a regra local de vigência de `reenvio.ts`; preservadas as janelas Shopify e a notificação do fulfillment existente. A ponte de candidatos admite devolução sem `pedido_id` quando o espelho Shopify o fornece.

### Views operacionais

- `vw_pedido_base`
- `vw_pedido_entrega`
- `vw_mesa_entrega`
- `vw_gestao_pedidos`
- `vw_venda_direta_gestao`
- `vw_gestao_marketplace`
- `vw_fila_marketplace_rastreio_parado`
- `vw_logistica_remessa`: status/previsão/entrega postal; vínculo de custos históricos preservado.
- `vw_shopify_pedidos_rastreio`: código vigente em reenvios, sem fallback ao antigo; sem novo código, fica vazio.
- `vw_gestao_b2c`: código/status pela fonte anterior atualizada; confirmação Shopify antiga não é testemunha vigente.

As fontes compostas atualizadas atendem também a Loja B2C, o drawer e exportação B2C, o detalhe do pedido, a Gestão Site SP, as mensagens de Venda Direta e as listas/contadores derivados. Não foram criados joins paralelos nas telas.

### Funções de leitura/automação

- `fn_rastreio_conciliar_entregue`
- `fn_b2c_abrir_devolucao_por_rastreio`
- `fn_mesa_sp_codigos_aguardando_coleta`
- `fn_mesa_sp_documentos`
- `fn_trg_pedido_trava_postagem_agendada`
- `fn_marketplace_acordar_agendados`
- `fn_b2c_rastreio`
- `fn_b2c_rastreamento`
- `fn_mesa_sp_despachar_por_rastreio`
- `fn_mesa_sp_despachar`: a conferência de dono continua histórica, mas bipe de código anterior é recusado.
- `fn_processo_devolucao_devidas`: só a seleção de rastreios operacionais; rastreio reverso do caso continua histórico.
- `fn_logistica_remessa_detalhe`: rastreio postal operacional, preservando documentos de frete.

### Gatilhos de efeitos no pedido

- `fn_trg_rastreio_pedido_entregue`
- `fn_trg_rastreio_pedido_em_transito`
- `fn_trg_rastreio_mesa_despachado`
- `fn_trg_shopify_fulfillment_entrega`

## Histórico preservado

Escritas SRO/manual/público, Frenet, marketplace, semeadura de prévias/faturas Correios e webhook Shopify permanecem na tabela. Atualizações históricas são permitidas, mas os gatilhos não propagam efeitos ao pedido.

Consultas por documento/código para frete, custos, postagens, diagnóstico, rastreio reverso da devolução e identidade de tarefas históricas permanecem na tabela. Elas não escolhem o rastreio atual do pedido. A fila do e-mail da NF não lê rastreio e foi preservada; mensagens ao cliente e notificação Shopify recebem a fonte vigente.

## Verificação

19 testes aprovados: 13 PostgreSQL isolados, quatro das janelas/ponte Shopify e dois do detalhe do pedido. Os testes exercitam os blocos efetivos das migrações e os gatilhos de entrega/trânsito/coleta/Shopify, além dos candidatos de devolução, conciliação e despacho manual: código antigo sem efeitos, novo com comportamento preservado, igualdade/data nula, ponte Shopify, reenvios repetidos, ausência de código novo e múltiplos volumes. Nenhuma rotina foi executada em produção.

Leitura autenticada do SHP-1423: `AP595844710BR` permanece no histórico, não aparece na fonte vigente, e o adapter Shopify retorna código vazio enquanto não há código novo registrado. O pedido foi somente consultado; nenhuma NF, devolução, entrega ou evento foi alterado nesta frente.