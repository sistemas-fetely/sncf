# VD-SC-CORREIOS — Correios na saída XPM SC (pedido novo, edição e Escolher CD)

## O que já existe (conferido no código/banco hoje)
- Pedido gravado: `useCotacaoTransportadora` (CotacaoTransportadoraVD.tsx) só cota Correios SC com `pedidoId` (`fn_correios_plano_volumes(p_pedido_id,'XPM-SC')` → `correios-cotar` → `opcoesCorreiosSC`). `VendaDiretaNovo` chama sem `pedidoId` → Correios nunca aparece.
- `fn_vd_calcular`: XPM SC exige `modo='transportadora'` e procura a opção em `fn_vd_cotar_transportadora` (só tabela + bling_id) → Correios recusado.
- `fn_vd_escolher_cd` → `vd_trocar_cd(..., p_frete_estimado, p_servico)` já aceita Correios SC (VD-SAI-SC-CORREIOS, 23/11): grava `endereco_entrega.servico`, agência pelo CD. `EscolhaCdLinhaVD` envia serviço/valor; **`EscolherCdVD` (gaveta) não envia** (`argsEscolhaCdVD(..., transportadora)` sem cotação) → divergência a corrigir.
- `transportadora_agencia_cd`: Correios → BENINCA (XPM-SC) e POWER POST (SITE-SP), ativos. `correios_cartao_postagem` tem cartão ativo para XPM-SC.
- `correios-cotar` já grava `frete_cotacao` e aceita `centro_codigo` (manuseio SC = 1 dia).

## Mudanças

### Banco (migrations, DDL com `SET LOCAL lock_timeout='3s'`)
1. `fn_correios_plano_volumes_miolo(p_itens jsonb, p_cep_destino text, p_centro_codigo text)` — corpo atual de caixas/peso/cubagem/limites extraído, sem mudar regra. `fn_correios_plano_volumes(p_pedido_id, p_centro_codigo)` passa a montar itens+CEP do pedido e chamar o miolo (mesma saída; prova antes × depois em pedidos reais).
2. `fn_correios_plano_volumes_itens(p_itens, p_cep_destino, p_centro_codigo)` — wrapper público (authenticated) do miolo.
3. `fn_vd_calcular`, ramo `transportadora` com XPM: se `p_entrega.servico` ∈ {PAC,SEDEX} e `transportadora_id` = Correios:
   - exige `cotacao_id` vivo em `frete_cotacao` (não vencido, CEP destino igual, origem = CEP da XPM SC, serviço igual); senão `RAISE 'Correios <serviço> exige cotação válida saindo da XPM SC — cote de novo.'` (sem plano B por tabela, nem SEDEX grátis);
   - serviço precisa estar ativo e **não expresso** em `correios_servico_codigo`;
   - `v_frete_info`: `fonte='correios_api'`, `servico`, `codigo_servico`, `cotacao_id`, `prazo_dias`, `data_prevista`, `transportadora_id/nome`, custo/cobrado; benefício de frete aplicado como hoje.
   - Transportadora comum segue pelo `fn_vd_cotar_transportadora` sem mudança; Frete Fetely/Retirada continuam proibidos na XPM; "transportadora só sai da XPM" igual.
4. `vd_editar_pedido` e `fn_balcao_vd_criar` herdam via `fn_vd_calcular`; conferir que repassam `servico`/`cotacao_id` de `p_entrega` para `endereco_entrega`/`transportadora_id` (ajuste cirúrgico só se descartarem).
5. `vd_trocar_cd`: quando `p_servico` vier, exigir a mesma validação (serviço não expresso ativo) — regra numa função comum `fn_vd_validar_correios_sc(...)` usada por `fn_vd_calcular` e `vd_trocar_cd`.

### Payload `p_entrega` (Correios SC)
```text
{ "modo": "transportadora",
  "transportadora_id": "<uuid Correios>",
  "servico": "PAC" | "SEDEX",
  "cotacao_id": "<frete_cotacao.id da cotação SC>",
  ...endereço como hoje }
```
Transportadora comum: igual a hoje (sem `servico`/`cotacao_id`).

### Front
- `CotacaoTransportadoraVD.tsx`: sem `pedidoId`, usa `fn_correios_plano_volumes_itens(itens, cep, 'XPM-SC')`; chave da query = CEP + itens. `correios-cotar` recebe `centro_codigo:'XPM-SC'` e devolve `cotacao_id` por serviço, guardado na opção. `correiosErro` continua na lista sem esconder transportadoras.
- `VendaDiretaNovo.tsx`: seleção por `chaveOpcaoVD` (id:serviço), envia `servico` + `cotacao_id` quando a opção é Correios.
- `EscolherCdVD.tsx`: passar a opção selecionada a `argsEscolhaCdVD` (igual à linha).
- Testes: `correiosScVD.test.ts` (payload Correios vs transportadora, gaveta envia serviço); teste SQL em `supabase/tests` para `fn_vd_calcular` (sem cotação → erro; cotação válida → fonte correios_api; Frete Fetely na XPM → erro) e igualdade do plano por pedido × por itens.

## Mesa / XPM — como o pedido Correios SC desce
- Bling: `enviar-pedido-bling` usa `fn_pedido_transportadora_efetiva` → agência BENINCA (de-para XPM-SC); já existe.
- XPM: `fn_xpm_payload_expedicao` manda `cpfCnpjTransportador` do `transportadora_id` do pedido (Correios), não da agência e sem serviço PAC/SEDEX. **Peça a confirmar/decidir:** quem gera a etiqueta Correios na XPM SC — (a) XPM imprime pelo Bling/agência com o cartão SC, ou (b) SNCF gera pré-postagem via `correios-prepostagem` (já escolhe cartão pelo CD; XPM-SC tem cartão ativo) e manda a etiqueta à XPM. Hoje não vi envio de etiqueta nem serviço no payload XPM, e a Mesa SP só trata saída SP. Proponho: primeiro passo do build é checar um pedido Correios SC já escolhido via Escolher CD (se houver) e como a XPM o despachou; se não houver caminho, fica como frente separada (não bloqueia a venda).

## Ordem
1. Miolo + wrapper itens + prova de igualdade. 2. Validação comum + `fn_vd_calcular`/`vd_trocar_cd`. 3. Front (novo, edição, gaveta). 4. Testes. 5. Verificação etiqueta/despacho XPM e relato.
