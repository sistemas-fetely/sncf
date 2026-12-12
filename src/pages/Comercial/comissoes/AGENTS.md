# Commercial commission validation
- MesaValidacao reads vw_comissao_validacao and submits decisions only through fn_comissao_validar; shared validation helpers check input and run sequential batches without duplicating commission calculations.
- Validation filters use URL state with the validacao prefix; decisions and existing apuração/directoria actions invalidate the validation queue so new commissions appear without a reload.
- Discount-band fixed-rate arithmetic lives only in the database views/RPCs and new apuração snapshots; screens use rotuloTaxaFixa for presentation and never recalculate historical apurações.
- Keep MesaValidacao mounted at the top even when empty; latest validation resolves profiles by user_id (not profile id), and Dash uses the existing authenticated queue cache without department-specific access exceptions.
