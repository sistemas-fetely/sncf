# Catálogo v2 e ML — novas colunas

## Por que apresentar o plano
O leitor e os geradores comportam as quatro colunas, mas a aplicação atual dos campos de Produto exige gravação no FOP. A descrição técnica não pode passar por esse caminho, conforme seu pedido. É necessário estender **o fluxo existente**, sem criar outra fila ou outra tela, para os novos campos exclusivos do SNCF.

**Célula vazia hoje é ignorada:** não apaga o valor do sistema. Manter esse comportamento nas quatro colunas.

## Entrega proposta
1. **Leitor:** reconhecer os cabeçalhos literais “Nome Comercial - Meli.”, “Agrupamento Meli”, “Descrição Tecnica” e “Descrição Comercial”, incluindo “Descrição Técnica”. Nome acima de 60 e agrupamento diferente de Sim/Não geram erro por célula/linha, sem interromper as demais linhas. Preservar quebras de linha nas descrições.
2. **Cadastro:** adicionar `agrupamento_meli` booleano nullable e `descricao_tecnica` text nullable. Registrar os campos na matriz atual; conferir também o registro de `nome_comercial_ml`, que existe como coluna mas não apareceu na matriz consultada. Usar as permissões atuais, sem conceder novos acessos.
3. **Aplicação, única extensão a confirmar:** manter nome e descrição comercial no caminho atual; proposta: os dois campos novos ficam apenas no SNCF, dentro da mesma confirmação, comparação de três valores e auditoria. Seguir a separação já existente para colunas de loja antes de montar qualquer envio ao FOP. Não enviar a descrição técnica ao FOP, Bling ou Shopify.
4. **ML:** Sim reúne somente outros Sim do mesmo nome Meli, com aviso quando sozinho; Não fica individual e bloqueia título coincidente com outro elegível; nulo mantém a inferência atual. Compartilhar a regra entre prévia e geração e preservar a cadeia de variações existente.
5. **Descrição única:** comercial ou padrão atual, mais o bloco técnico quando informado; aplicar a limpeza existente ao texto inteiro. Os dois geradores usam a mesma regra, inclusive na alteração de Condições gerais.
6. **Exportação e prova:** conservar o bloco das quatro colunas na ordem solicitada, sem duplicar a descrição comercial; testar o XLSX gerado e o leitor com os cabeçalhos literais, limites, Sim/Não e vazios. Executar uma leitura `ambiente=teste`, com três linhas, sem aplicar ou tocar a base oficial.

## Detalhes técnicos
- Migração aditiva com `lock_timeout='3s'`, campos inicialmente nulos, sem backfill de produtos; preservar RLS/GRANT existentes e registrar as portas na matriz atual.
- Estender a aplicação existente para respeitar a porta de escrita dos novos campos locais; não criar uma estrutura paralela nem registrar aplicação como “gravado no FOP” nesses casos.
- Proteger também a porta `gravar-produto-fop` e conferir que as atualizações do espelho preservam os campos locais.
- A exportação continua no gerador v2 atual; as regras ML continuam nos helpers compartilhados existentes.
- Entregar migração, testes, identificação da leitura isolada e commit; implantar somente as funções necessárias, **sem publicar o front**.

## Situação
A descrição/retirada do pedido anterior já foi entregue; esta ampliação ainda não alterou código, banco ou funções publicadas.