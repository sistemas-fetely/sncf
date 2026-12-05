---
name: Expectativa de recebimento do cliente (VD)
description: Data informada pelo vendedor; só informativa, nunca entra em meta, previsão ou prazo
type: feature
---
- "Cliente espera receber em" é a data que o vendedor informa; NÃO é a Meta Pedido (data_entrega_prevista).
- Nunca alimenta meta, previsão, vw_pedido_entrega nem cálculo de prazo.
- Criação não aceita data passada; toda mudança gera evento no pedido.
- Gaveta edita para quem pode editar pedido VD; bloqueado em cancelado/entregue.
- Lista: atenção se falta ≤1 dia, erro se passou, ambos só quando não entregue.
