# Devolução (shared)

- Devolution NF auto-transmission runs only through `_shared/devolucao/transmitir-nf-dev.ts` (durable reservation in `devolucao_nf_envio.envio_em` before the POST, never resent), gated by `fn_devolucao_nf_auto`, so the on/off switch lives in the database.
- B2C return reenvio reuses the Refaturar substitute-NF engine (`fn_devolucao_usa_motor_substituta`); its substitution never calls `fn_nf_estornar_estoque` (goods re-entered via the return check), and `devolucao.reenvio_xpm_anterior` keeps the replaced XPM expedition from being adopted or treated as live.
