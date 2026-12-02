CREATE OR REPLACE FUNCTION public.fn_b2c_abrir_devolucao_por_rastreio(p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row record; v_res jsonb; v_abertas jsonb := '[]'::jsonb; v_erros jsonb := '[]'::jsonb; v_n int := 0;
BEGIN
  -- PONTE RASTREIO -> DEVOLUCAO (24/09/2026, frente-b2c-rastreio).
  -- O pedido devolvido nao e assunto da Loja B2C: ele sai do funil de entrega e vira
  -- um caso de logistica reversa com numero proprio. Esta funcao so REGISTRA o fato
  -- observado pela transportadora (objeto retornando). O desfecho nasce 'nenhum':
  -- reembolso, troca ou haver e decisao humana na tela de devolucao.
  -- motivo_codigo so e preenchido quando o codigo dos Correios diz a causa; quando o
  -- evento e generico ("Devolvido"), fica NULL para a pessoa classificar.
  FOR v_row IN
    SELECT sp.shopify_id, sp.order_name, r.status_atual,
           (SELECT e->>'codigo'||'/'||(e->>'tipo')
              FROM jsonb_array_elements(COALESCE(r.eventos,'[]'::jsonb)) e
             ORDER BY e->>'dtHrCriado' DESC NULLS LAST LIMIT 1) AS par
      FROM shopify_pedidos sp
      JOIN pedido_rastreamento r ON r.codigo_rastreio = sp.tracking_number
     WHERE r.estado_canonico = 'devolucao'
       -- 21/11/2026 (Flávio): só abre quando o objeto foi ENTREGUE AO REMETENTE (BDE/23 como último evento)
       -- NA CIDADE DA POSTAGEM (o CD que despachou). "Não entregue" sozinho não abre; "entregue ao remetente"
       -- em outra cidade (ex.: DEV-B2C-1069, Barueri) é entrega na região da cliente, não retorno.
       AND (SELECT (e->>'codigo')||'/'||(e->>'tipo') FROM jsonb_array_elements(COALESCE(r.eventos,'[]'::jsonb)) e
             ORDER BY e->>'dtHrCriado' DESC NULLS LAST LIMIT 1) = 'BDE/23'
       AND upper((SELECT e->'unidade'->'endereco'->>'cidade' FROM jsonb_array_elements(COALESCE(r.eventos,'[]'::jsonb)) e
                   WHERE e->>'codigo'='BDE' AND e->>'tipo'='23' ORDER BY e->>'dtHrCriado' DESC NULLS LAST LIMIT 1))
         = upper((SELECT e->'unidade'->'endereco'->>'cidade' FROM jsonb_array_elements(COALESCE(r.eventos,'[]'::jsonb)) e
                   WHERE e->>'codigo'='PO' ORDER BY e->>'dtHrCriado' ASC NULLS LAST LIMIT 1))
       AND sp.cancelled_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM devolucao d
                        WHERE d.shopify_pedido_id = sp.shopify_id AND d.status <> 'cancelada')
     ORDER BY sp.order_name
  LOOP
    v_n := v_n + 1;
    IF p_dry_run THEN
      v_abertas := v_abertas || jsonb_build_object('pedido', v_row.order_name, 'par', v_row.par,
                     'motivo_texto', 'Rastreio: '||COALESCE(v_row.status_atual,'devolvido'),
                     'motivo_codigo', CASE WHEN v_row.par IN ('BDE/06','BDE/10','BDE/99','BDI/26')
                                           THEN 'destinatario_nao_localizado' ELSE NULL END);
    ELSE
      BEGIN
        v_res := public.registrar_devolucao_b2c(
                   v_row.shopify_id,
                   'Aberta automaticamente pelo rastreio: '||COALESCE(v_row.status_atual,'objeto em devolucao')
                     ||COALESCE(' ('||v_row.par||')',''),
                   CASE WHEN v_row.par IN ('BDE/06','BDE/10','BDE/99','BDI/26')
                        THEN 'destinatario_nao_localizado' ELSE NULL END,
                   'nenhum');
        v_abertas := v_abertas || jsonb_build_object('pedido', v_row.order_name,
                                   'devolucao', v_res->>'devolucao_numero');
      EXCEPTION WHEN OTHERS THEN
        v_erros := v_erros || jsonb_build_object('pedido', v_row.order_name, 'erro', SQLERRM);
      END;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('dry_run', p_dry_run, 'candidatos', v_n, 'abertas', v_abertas, 'erros', v_erros);
END $function$