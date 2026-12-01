SET LOCAL lock_timeout = '3s';
DO $migration$
DECLARE
  v_def text;
  v_anchor text := E'    v_dev := NULL; v_tipo := NULL;\n    -- (b) NF de devolução vinculada';
  v_branch text := $branch$    v_dev := NULL; v_tipo := NULL;
    -- TERMO-ESPELHO-CORRECAO (01/12/2026): registro fiscal da XPM não prova retorno físico.
    -- Só a NF de devolução de refaturar com estorno efetivo e saldo original zerado.
    SELECT d.* INTO v_dev FROM devolucao d
     WHERE d.finalidade = 'refaturar' AND d.status <> 'cancelada'
       AND (ltrim(d.nf_dev_numero, '0') = v_n
            OR d.nf_devolucao = v_n
            OR (d.nf_devolucao ~ '^[0-9]{44}$'
                AND ltrim(substring(d.nf_devolucao FROM 26 FOR 9), '0') = v_n))
       AND EXISTS (SELECT 1 FROM movimentacao_estoque m
                    WHERE m.nf_saida_id = d.nf_original_id AND m.origem = 'estorno_nf_cancelada')
       AND NOT EXISTS (SELECT 1 FROM movimentacao_estoque m
                        WHERE m.nf_saida_id = d.nf_original_id
                        GROUP BY m.sku, m.condicao, m.centro_id, m.motivo
                       HAVING sum(m.quantidade) <> 0)
     ORDER BY d.criado_em DESC LIMIT 1;
    IF v_dev.id IS NOT NULL THEN
      DELETE FROM movimentacao_estoque m USING xpm_termo_linha l
       WHERE m.referencia = v_te.numero AND m.origem = 'xpm_termo' AND m.sku = l.sku
         AND l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero, '0') = v_n;
      UPDATE sncf_tarefas SET status = 'concluida', updated_at = now()
       WHERE processo_id = p_te_id AND status NOT IN ('concluida', 'cancelada')
         AND ((titulo LIKE 'NF FALTANTE %' AND ltrim(split_part(titulo, ' ', 3), '0') = v_n)
              OR (titulo LIKE 'RETORNO SEM DEVOLUÇÃO — documento %'
                  AND ltrim(split_part(titulo, ' ', 6), '0') = v_n));
      UPDATE devolucao
         SET observacao = concat_ws(E'\n', observacao,
               format('Termo XPM %s (espelho da NF %s) — sem movimento de estoque', v_te.numero,
                      coalesce(nullif(ltrim(v_dev.nf_dev_numero, '0'), ''),
                               nullif(ltrim(substring(v_dev.nf_devolucao FROM 26 FOR 9), '0'), ''), v_n)))
       WHERE id = v_dev.id
         AND strpos(coalesce(observacao, ''), format('Termo XPM %s (espelho da NF ', v_te.numero)) = 0;
      v_det := v_det || jsonb_build_object('documento', v_n, 'devolucao', v_dev.numero,
                                          'resultado', 'termo_espelho_correcao');
      CONTINUE; -- Nunca cai em retorno sem devolução ou reabre a correção.
    END IF;
    v_dev := NULL;
    -- (b) NF de devolução vinculada$branch$;
BEGIN
  v_def := pg_get_functiondef('public.fn_termo_rotear_devolucao(uuid)'::regprocedure);
  IF strpos(v_def, 'TERMO-ESPELHO-CORRECAO') > 0 THEN
    RAISE EXCEPTION 'A regra de termo espelho já existe; revisar antes de substituir.';
  END IF;
  IF strpos(v_def, v_anchor) = 0 OR
     length(v_def) - length(replace(v_def, v_anchor, '')) <> length(v_anchor) THEN
    RAISE EXCEPTION 'Roteador mudou: ponto único de inserção da regra não encontrado.';
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch);
END;
$migration$;