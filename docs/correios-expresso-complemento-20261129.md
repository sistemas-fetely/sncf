# Correios Expresso — complemento

## Regra
O expresso escolhido no Site SP precisa continuar válido depois da criação, no envio ao Bling, nas mensagens e na etiqueta. Só é oferecido com cotação válida e preço; nunca grátis. SC/reposição e Shopify conservam seu comportamento.

## Caminhos conferidos por leitura de código
- `enviar-pedido-bling-b2c`, ramo Venda Direta: corrigido para validar modos ativos na dimensão e usar o serviço Bling SEDEX nos volumes expressos, exigindo essa configuração. Ramo Shopify preservado.
- `recebe-pedido`, Balcão: corrigido para ordenar os serviços pela dimensão, filtrar expressos pela origem Site SP e pela cotação com preço, recusar frete expresso gratuito e devolver `data_prevista`. Cálculo e criação permanecem nas RPCs existentes.
- `CotacaoApiCorreios`: corrigida a lista restrita a PAC/SEDEX; passa serviços elegíveis pela origem e mostra previsão. Cotação real autenticada: SP → 01001000 mostrou SEDEX 12, SEDEX e PAC; XPM-SC → mesmo CEP mostrou somente SEDEX/PAC.
- `escolherCdVD` e `EscolherCdVD`: tipo do serviço ampliado para o valor da dimensão; confirmação SP continua sem sobrescrever preço/serviço, SC mantém argumentos existentes.
- `MensagensVendaDireta`: classificação já usava a dimensão; corrigida a preservação do rótulo expresso comprado quando o SRO informa apenas a categoria SEDEX.
- `EntregaVendaDireta` e trecho de criação em `VendaDiretaNovo`: já oferecem expressos pela dimensão/cotação, excluem benefícios grátis e exigem cotação; dominância restrita a PAC/SEDEX.
- `useCotacaoCorreios`: já filtra expressos por CEP de origem Site SP, mantém data e serviço canônico na estimativa e no cache B2B.
- `CompararTransportadorasDialog`: já aceita opções expressas e repassa a opção selecionada; não tem lista PAC/SEDEX.
- `EstacaoDocumentos`: seletor já lê dimensão ativa e envia serviço canônico para pré-postagem.
- `SeloServicoCorreios`, `ImpressaoPedidoVD` e `useMesaSp.lerZplCorreios`: já resolvem rótulos pela dimensão, inclusive na impressão.
- `correios-prepostagem`: já valida serviço ativo na dimensão e usa seu código real no envio aos Correios; mantém pré-postagem viva e exige motivo para troca.
- `etiquetaCorreiosZpl`: já aceita rótulo/código do envio gravado sem lista fixa.
- `correios-rastreio` e `correios-rastreio-sync`: usam código do objeto, sem filtro por serviço; SRO pode devolver categoria genérica, tratada nas mensagens.
- `correios-cotar`: já lê dimensão ativa/ordem, limita horário e devolve datas/código/modo.
- `correiosScVD`, `CotacaoTransportadoraVD` e `useFretesReposicaoSp`: lidos e preservados conforme exclusão explícita; opções continuam PAC/SEDEX.

## Banco conferido somente por leitura
- `fn_vd_calcular_nucleo`: dimensão ativa, cotação obrigatória para expressos, sem grátis/plano B expresso, limite de horário e `data_prevista` já implementados.
- `fn_mesa_sp_servico_correios`: serviço do cliente por modo na dimensão; pré-postagem viva determina o serviço efetivo.
- `fn_mesa_sp_dados_impressao`: transmite serviço efetivo/cliente da função acima.
- `fn_vd_escolher_cd`: confirmar origem preserva o pedido; troca delega para a função existente com preço/serviço.

## Validação e limites
29 testes Bun da porta FOP, 20 testes Deno do envio Bling, 53 testes Vitest de mensagens/CD/SC/calendário/etiqueta aprovados; Deno check das duas edges e compilação automática OK. Implantadas somente `recebe-pedido` e `enviar-pedido-bling-b2c`.

Não foi criado/enviado pedido real, nem gerada/trocada etiqueta real. FOP autenticado foi exercitado com dependências simuladas nos testes, não com token real do FOP. Nenhum pedido encerrado, configuração, permissão, tabela ou função do banco foi alterado. Front não publicado.