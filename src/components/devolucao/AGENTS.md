- The Garantias tab, its counter and the small icon on returns all read one `useGarantiaCasos` query of `vw_garantia_caso`; filters live in the tested `src/lib/devolucao/garantiasAba.ts`, and the case URL is `?aba=garantias&caso=<id>`.
- Site SP/B2B "nada pago" for the Sem ressarcimento choice comes only from `fn_pedido_nada_pago` (same rule as `decidir_desfecho_devolucao`), and option/button rules live in tested `src/lib/devolucao/desfechoCancelamento.ts`, because the client cannot read receipts and the database decides.

- Marketplace cancellation reads its channel label and route from fn_pedido_momento; xpm_cancelamento_manual is display-only, and confirmation requires executado=true to avoid announcing a refused operation.
