# NF direta
- Direct-NF items (TRS, acerto, bonificação) send `codigo` = `sncf_produtos.codigo_externo` via `codigoItemBling` in `_shared/nf-direta/gerar.ts` (fail-loud before Bling), because an internal SKU made Bling treat items as untaxed loose items and create empty cards; an errored, unauthorized draft is repaired in place by `repararNfDireta` (PUT keeping the number), never re-created.
