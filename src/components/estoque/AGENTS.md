# Stock UI
- MiniaturaProduto keeps its default click-to-expand behavior; its compact variant uses hover expansion and an empty fixed-size slot for Central stock rows, preserving other callers.
- Replenishment table rules live in the tested pure `reposicaoSpTabela` helper; catalog categories join by registration code, and transfer payloads use the full tab selection rather than filtered rows to preserve hidden selections.
- Inventory validity is calculated by the tested `contagemValidade` helper from the table parameter and paginated latest per-center counts; keep total-session zeroing independent of the overdue list so valid stock is not silently excluded.
- Central and Cockpit consume one operational-queue hook and pure SKU selector; keep counts global and intersect SKU sets with each screen's filters so their queue never diverges.
- Alert transfers use the existing navigation-state replenishment payload, never browser storage or automatic order creation, so the operator reviews quantities before creating a TRS.- Inventory counting is a session of scanned items kept in the tested pure helper `src/lib/estoque/contagemSessao.ts` (sum/undo/remove/total×partial); its per centro+date draft is the second sanctioned browser-storage exception (Flavio 09/11/2026), so a reload never loses a count.

- Repor SP min/ceiling edits go only through reposicao_excecao_definir/remover and reposicao_regua_atualizar (validation in tested src/lib/estoque/reposicaoMinTeto.ts), then invalidate ["reposicao-sp"], so the view stays the single source of the applied min/ceiling.
- Stock returns never use the inactive `quarentena` condition: conference "Íntegro" writes `sadio`, because the quarantine release step was eliminated (09/12/2026).
