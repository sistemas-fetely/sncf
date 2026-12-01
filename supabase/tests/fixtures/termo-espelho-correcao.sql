-- Minimal production-shaped tables; no business functions are mocked.
CREATE TABLE centro_distribuicao(id uuid, codigo text);
CREATE TABLE termo_entrada(id uuid, numero text, centro_id uuid, data_recebimento date);
CREATE TABLE xpm_termo_linha(termo_entrada_id uuid, nf_numero text, nf_id bigint, sku text, qtd_recebida numeric);
CREATE TABLE devolucao(id uuid, numero text, finalidade text, status text, nf_dev_numero text, nf_devolucao text, nf_original_id uuid, criado_em timestamptz, shopify_pedido_id text, pedido_id uuid, sem_retorno_fisico boolean, recebido_em timestamptz, encerrado_em timestamptz, encerrado_por uuid, observacao text);
CREATE TABLE movimentacao_estoque(sku text, quantidade numeric, origem text, referencia text, nf_saida_id uuid, condicao text, centro_id uuid, motivo text, doc_tipo text, doc_numero text, nf_entrada_id bigint, importacao_pedido_id bigint, obs text);
CREATE TABLE sncf_tarefas(id uuid, processo_id uuid, status text, titulo text, descricao text, area_destino text, updated_at timestamptz);
CREATE TABLE nfs_stage(id uuid, nf_numero text);
CREATE TABLE nf_devolucao_vinculo(nfs_stage_id uuid, status text, devolucao_id uuid, nf_saida_id uuid);
CREATE TABLE nfs_emitidas(id uuid, numero text, situacao text, numero_pedido_loja text, pedido_venda_id uuid);
CREATE TABLE shopify_pedidos(shopify_id text, order_name text);
CREATE TABLE pedidos(id uuid, id_externo text);
CREATE TABLE vw_devolucao_retorno_pendente(devolucao_id uuid, sku text, qtd_pendente numeric);

-- Original production router before migration 0147; tests apply the actual migration.
CREATE OR REPLACE FUNCTION public.fn_termo_rotear_devolucao(p_te_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_te record; v_n text; v_dev record; v_rows jsonb; v_div text[]; v_det jsonb := '[]'::jsonb;
  v_n_dev int := 0; v_n_sem int := 0; r record; v_pend numeric; v_res jsonb; v_tipo text; v_data timestamptz; v_cands uuid[];
BEGIN
  SELECT t.*, c.codigo AS centro_codigo INTO v_te FROM termo_entrada t JOIN centro_distribuicao c ON c.id = t.centro_id WHERE t.id = p_te_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'termo não encontrado'); END IF;
  v_data := least(v_te.data_recebimento::timestamptz + interval '12 hours', now());

  -- TERMO-DE-RETORNO v2 (22/11/2026, OK Flávio). Linha sem NF de compra pode ser retorno. O documento da XPM pode ser:
  -- (a) NF de VENDA da Fetely (cancelamento/recusa), (b) NF de DEVOLUÇÃO do cliente (nfs_stage + nf_devolucao_vinculo),
  -- (c) número do PEDIDO (ex.: 1399 = #1399/SHP-1399). Achou devolução -> recebe/confere. Não achou -> retorno real
  -- sem devolução: estoque fica (verdade física) em quarentena + tarefa para abrir a devolução.
  FOR v_n IN SELECT DISTINCT ltrim(l.nf_numero,'0') FROM xpm_termo_linha l
              WHERE l.termo_entrada_id = p_te_id AND l.nf_id IS NULL AND NULLIF(l.nf_numero,'') IS NOT NULL
  LOOP
    v_dev := NULL; v_tipo := NULL;
    -- (b) NF de devolução vinculada
    SELECT d.* INTO v_dev FROM nfs_stage s JOIN nf_devolucao_vinculo v ON v.nfs_stage_id = s.id AND v.status = 'confirmado'
      JOIN devolucao d ON d.status <> 'cancelada' AND (d.id = v.devolucao_id OR d.nf_original_id = v.nf_saida_id)
     WHERE ltrim(s.nf_numero,'0') = v_n ORDER BY (d.id = v.devolucao_id) DESC, d.criado_em DESC LIMIT 1;
    IF v_dev.id IS NOT NULL THEN v_tipo := 'nf_devolucao'; END IF;
    -- (a) NF de venda
    IF v_dev.id IS NULL THEN
      SELECT d.* INTO v_dev FROM nfs_emitidas n JOIN devolucao d ON d.status <> 'cancelada'
        AND (d.nf_original_id = n.id OR (n.numero_pedido_loja IS NOT NULL AND d.shopify_pedido_id = n.numero_pedido_loja)
             OR (n.pedido_venda_id IS NOT NULL AND d.pedido_id = n.pedido_venda_id))
       WHERE ltrim(n.numero,'0') = v_n AND n.situacao = 'autorizada' ORDER BY d.criado_em DESC LIMIT 1;
      IF v_dev.id IS NOT NULL THEN v_tipo := 'nf_venda'; END IF;
    END IF;
    -- (c) número do pedido
    IF v_dev.id IS NULL THEN
      SELECT d.* INTO v_dev FROM devolucao d
        LEFT JOIN shopify_pedidos sp ON sp.shopify_id = d.shopify_pedido_id
        LEFT JOIN pedidos p ON p.id = d.pedido_id
       WHERE d.status <> 'cancelada' AND (sp.order_name = '#'||v_n OR p.id_externo IN ('SHP-'||v_n, v_n))
       ORDER BY d.criado_em DESC LIMIT 1;
      IF v_dev.id IS NOT NULL THEN v_tipo := 'pedido'; END IF;
    END IF;

    -- (d) TERMO-POR-CONTEUDO (25/11/2026, OK Flávio, caso DEV-2380 "NF 23802"): documento não casa com nada →
    -- devolução aberta cujos itens PENDENTES batem exatamente (mesmos SKUs, mesmas quantidades) com as linhas do termo. Só se for única.
    IF v_dev.id IS NULL THEN
      SELECT array_agg(c.devolucao_id) INTO v_cands FROM (
        SELECT p.devolucao_id FROM vw_devolucao_retorno_pendente p
         GROUP BY p.devolucao_id
        HAVING count(*) = (SELECT count(DISTINCT l.sku) FROM xpm_termo_linha l WHERE l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n)
           AND bool_and(p.qtd_pendente = (SELECT sum(l.qtd_recebida) FROM xpm_termo_linha l WHERE l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n AND l.sku = p.sku))
      ) c;
      IF coalesce(array_length(v_cands,1),0) = 1 THEN
        SELECT d.* INTO v_dev FROM devolucao d WHERE d.id = v_cands[1];
        v_tipo := 'conteudo';
      END IF;
    END IF;

    IF v_dev.id IS NULL THEN
      -- é retorno? (NF de venda, NF de devolução ou pedido conhecido) -> estoque em quarentena + tarefa
      IF EXISTS (SELECT 1 FROM nfs_emitidas WHERE ltrim(numero,'0') = v_n AND situacao='autorizada')
         OR EXISTS (SELECT 1 FROM nfs_stage s JOIN nf_devolucao_vinculo v ON v.nfs_stage_id = s.id WHERE ltrim(s.nf_numero,'0') = v_n)
         OR EXISTS (SELECT 1 FROM shopify_pedidos WHERE order_name = '#'||v_n) THEN
        UPDATE movimentacao_estoque m SET condicao = 'quarentena', motivo = 'devolucao_cliente', origem = 'devolucao_cliente',
               doc_tipo = 'nf_devolucao', doc_numero = v_n, nf_entrada_id = NULL, importacao_pedido_id = NULL,
               obs = 'Retorno SEM devolução aberta — documento '||v_n||' — Termo '||v_te.numero
          FROM xpm_termo_linha l
         WHERE m.referencia = v_te.numero AND m.origem = 'xpm_termo' AND m.sku = l.sku
           AND l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n;
        UPDATE sncf_tarefas SET titulo = 'RETORNO SEM DEVOLUÇÃO — documento '||v_n||' — Termo '||v_te.numero,
               descricao = 'A XPM recebeu de volta mercadoria do documento '||v_n||' (Termo '||v_te.numero||'). Não há devolução aberta: o estoque entrou em quarentena. Abra a devolução (decidir reembolso/reenvio) e vincule.',
               area_destino = 'sops', updated_at = now()
         WHERE processo_id = p_te_id AND status = 'pendente' AND ltrim(split_part(titulo,' ',3),'0') = v_n AND titulo LIKE 'NF FALTANTE %';
        v_n_sem := v_n_sem + 1;
        v_det := v_det || jsonb_build_object('documento', v_n, 'resultado', 'retorno_sem_devolucao');
      END IF;
      CONTINUE;  -- não é retorno: segue NF FALTANTE de compra
    END IF;

    IF v_dev.status IN ('encerrada','retorno_concluido') THEN
      IF v_dev.sem_retorno_fisico IS TRUE OR v_dev.recebido_em IS NULL THEN
        UPDATE devolucao SET status = 'aguardando_retorno', sem_retorno_fisico = false, encerrado_em = NULL, encerrado_por = NULL,
               observacao = concat_ws(E'\n', observacao, to_char(now() at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')||' · reaberta: Termo XPM '||v_te.numero||' provou retorno físico')
         WHERE id = v_dev.id;
      ELSE
        -- já recebida e conferida: termo repetido para essa devolução -> não lança de novo
        DELETE FROM movimentacao_estoque m USING xpm_termo_linha l
         WHERE m.referencia = v_te.numero AND m.origem = 'xpm_termo' AND m.sku = l.sku
           AND l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n;
        UPDATE sncf_tarefas SET status = 'concluida', updated_at = now()
         WHERE processo_id = p_te_id AND status = 'pendente' AND titulo LIKE 'NF FALTANTE %' AND ltrim(split_part(titulo,' ',3),'0') = v_n;
        v_det := v_det || jsonb_build_object('documento', v_n, 'devolucao', v_dev.numero, 'resultado', 'ja_recebida');
        CONTINUE;
      END IF;
    END IF;

    DELETE FROM movimentacao_estoque m USING xpm_termo_linha l
     WHERE m.referencia = v_te.numero AND m.origem = 'xpm_termo' AND m.sku = l.sku
       AND l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n;
    IF v_dev.recebido_em IS NULL THEN
      PERFORM declarar_recebimento_devolucao(v_dev.id, v_te.centro_codigo, 'Termo XPM '||v_te.numero||' (documento '||v_n||')', v_data);
    END IF;

    v_rows := '[]'::jsonb; v_div := '{}';
    FOR r IN SELECT l.sku, sum(l.qtd_recebida) AS qtd FROM xpm_termo_linha l
              WHERE l.termo_entrada_id = p_te_id AND ltrim(l.nf_numero,'0') = v_n GROUP BY l.sku LOOP
      SELECT qtd_pendente INTO v_pend FROM vw_devolucao_retorno_pendente WHERE devolucao_id = v_dev.id AND sku = r.sku;
      IF v_pend IS NULL OR v_pend <= 0 THEN
        v_div := v_div || (r.sku||': '||r.qtd||' un recebidas, não pendentes na devolução');
      ELSIF r.qtd > v_pend THEN
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', v_pend, 'condicao', 'quarentena');
        v_div := v_div || (r.sku||': '||r.qtd||' un recebidas, '||v_pend||' pendentes');
      ELSE
        v_rows := v_rows || jsonb_build_object('sku', r.sku, 'qtd', r.qtd, 'condicao', 'quarentena');
      END IF;
    END LOOP;
    v_res := NULL;
    IF jsonb_array_length(v_rows) > 0 THEN
      v_res := registrar_retorno_devolucao(v_dev.id, v_rows, v_n, 'Termo XPM '||v_te.numero, v_te.centro_codigo, v_data);
    END IF;
    IF array_length(v_div,1) > 0 THEN
      UPDATE devolucao SET observacao = concat_ws(E'\n', observacao, to_char(now() at time zone 'America/Sao_Paulo','DD/MM/YYYY HH24:MI')||' · DIVERGÊNCIA Termo '||v_te.numero||': '||array_to_string(v_div,'; '))
       WHERE id = v_dev.id;
    END IF;
    UPDATE sncf_tarefas SET status = 'concluida', updated_at = now()
     WHERE processo_id = p_te_id AND status = 'pendente' AND titulo LIKE 'NF FALTANTE %' AND ltrim(split_part(titulo,' ',3),'0') = v_n;
    v_n_dev := v_n_dev + 1;
    v_det := v_det || jsonb_build_object('documento', v_n, 'tipo', v_tipo, 'devolucao', v_dev.numero, 'resultado', 'recebida', 'divergencias', to_jsonb(v_div), 'conferencia', v_res);
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'devolucoes_recebidas', v_n_dev, 'retornos_sem_devolucao', v_n_sem, 'detalhe', v_det);
END $function$;
