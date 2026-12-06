# TRS-CATALOGO — modo "Catálogo" e lista única de itens

## O que muda para o usuário
- Nova aba "Catálogo" nos itens da Nova transferência (Física, Regularização e Simples Remessa).
- Tabela de produtos ativos com filtros, preenchimento em lote e "Adicionar à transferência (N SKUs · M kits)".
- Abaixo das abas, sempre visível, a lista "Itens da transferência" (código, produto, qtd editável, remover, "Limpar tudo" com confirmação).
- Trocar de aba não apaga mais nada. Sugestão do motor, Colar da planilha e Catálogo somam à lista. Para SKU repetido vale a qtd nova (não soma).

## Estado dos itens entre os modos
```text
 Item a item ─┐
 Colar ───────┤  mesclarItens(atuais, novos)  →  form.itens (useFieldArray)  →  lista "Itens" + rodapé fixo
 Sugestão ────┤  (SKU repetido: troca a qtd;
 Catálogo ────┘   novo: entra no fim)
```
- `form.itens` continua a única fonte. O rodapé, a validação do schema e o envio ficam iguais.
- `trocarModo` deixa de chamar `replace`: só troca a aba e limpa o rascunho da colagem.
- Item a item: a linha vazia em edição fica na própria aba; ao escolher o SKU, ela entra na lista pela mesma mesclagem. Assim um SKU repetido atualiza a qtd em vez de duplicar a linha.
- Colar: a prévia continua na aba, e um botão "Adicionar à transferência" mescla. Hoje mudar o texto substitui tudo; passa a não mexer na lista até o clique.
- Sugestão: `usarSugestao` mantém destino SITE-SP, finalidade e preferência de frete, e troca `replace` por mesclagem.
- Catálogo: as quantidades da tabela são estado local da aba e zeram depois de adicionar. Filtros, ordenação e agrupamento ficam na URL (`useEstadoTela`, com prefixo próprio `cat_`) e se mantêm.

## De onde vem cada coluna (Catálogo)
| Coluna | Fonte |
|---|---|
| Código / Produto | `sncf_produtos` (cod via `CodProduto`, `nome_completo`), `ativo = true` |
| Coleção / Família / Grupo / Classe | `sncf_produtos` (mesmos campos e rótulos que o Repor SP usa) |
| Inner | `inner_kits` do produto (vazio = 1 no cálculo) |
| Disponível na origem | `vw_estoque_centro.disponivel` do centro XPM-SC |
| Disponível no destino | `vw_estoque_centro.disponivel` do destino escolhido; "—" sem destino |
| Já na transferência | `form.itens` atual |
| Qtd | input local |
| Mín/Teto (só para a regra "completar") | `vw_reposicao_sp.minimo / teto / disp_sp / em_transito`, só quando o destino é SITE-SP |

As leituras usam `buscarTodos` (`src/lib/supabaseLotes.ts`) em lotes de 1.000, juntadas por SKU no front. Antes de codar, confirmo os nomes exatos de coleção, família, grupo e classe em `sncf_produtos`.

## Regras do preenchimento em lote (helper puro testado)
`src/lib/transferencias/catalogoLote.ts`:
- `fixa(X)` → X.
- `inners(X)` → X × (inner_kits || 1).
- `saldo` → disponível na origem (mínimo 0).
- `teto` → max(0, teto − disp_sp − em_transito), a mesma régua do Repor SP. Fica desabilitada com o motivo: "só para destino Site SP" ou "sem mín/teto".
- Em Física, cada quantidade é limitada ao saldo da origem e a função devolve quantos SKUs foram cortados (aviso). Em Regularização e Remessa não corta.
- `mesclarItens(atuais, novos)` → `{ itens, novos, atualizados }`, usado pelo toast e por todos os modos.

## Arquivos
Criar:
- `src/components/transferencias/CatalogoTransferencia.tsx`: a aba (tabela, filtros, lote, botão adicionar).
- `src/components/transferencias/ItensTransferenciaLista.tsx`: a lista única.
- `src/lib/transferencias/catalogoLote.ts` + `catalogoLote.test.ts`.

Alterar:
- `NovaTransferenciaForm.tsx`: nova aba, lista, `trocarModo` sem replace, mesclagem em sugestão, colagem, `?sku=` e item a item.

Não alterar:
- `PainelReposicaoSp`. Reaproveito só componentes que já são compartilhados (`FiltroMultiSelect`, `CabecalhoOrdenavel`, `LINHA_CABECALHO_COLADO`) e copio o visual. Não extraio nada dele, para não arriscar a Central de Estoque.
- `criar_pedido_transferencia`, `criar_remessa`, `ComoVaiReposicao`, schema.

## O que pode quebrar e como trato
- **Carga da Central de Estoque (`location.state`):** hoje ela substitui tudo. Abre num formulário novo, então mesclar com a lista vazia dá o mesmo resultado. `cargaAplicada` continua evitando aplicar duas vezes.
- **`?sku=`:** hoje faz `replace` com 1 item. Passa a mesclar; em formulário novo o resultado é igual.
- **Frete da sugestão:** `limparSugestao` roda ao trocar de aba e de destino. Se o usuário juntar itens do Catálogo depois de escolher o frete, o valor cotado pode ficar defasado. Proposta: limpar `freteEscolhido` sempre que a lista mudar por um modo que não seja a sugestão.
- **Validação "itens vazios":** a linha vazia padrão do Item a item sai da lista, então o erro de "inclua ao menos um item" passa a aparecer só no envio, o que é o esperado.
- **Física sem saldo:** a mesclagem não corta quantidades editadas à mão na lista. O corte vale só para o lote, como pedido.
- **Volume:** cerca de 1.4 mil produtos e duas leituras de estoque. A tabela é paginada ou virtualizada se a renderização ficar lenta.

## Verificação
- Testes do helper: as quatro regras, o corte em Física e a mesclagem (novos × atualizados).
- Typecheck e testes existentes de transferências.
- No navegador: montar uma lista pelo Catálogo, trocar para Sugestão e voltar sem perder itens, e abrir a tela com `?sku=` e com carga da Central.
