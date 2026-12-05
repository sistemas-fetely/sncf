SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fn_safrapay_nsu_norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT nullif(ltrim(btrim(coalesce(p, '')), '0'), '') $$;

CREATE TABLE IF NOT EXISTS public.safrapay_venda_vinculo (
  nsu text PRIMARY KEY REFERENCES public.safrapay_venda(nsu) ON DELETE CASCADE,
  origem text NOT NULL CHECK (origem IN ('valor_horario')),
  link_id uuid NOT NULL REFERENCES public.pagamento_link(id),
  pedido_id uuid,
  titulo_id uuid,
  diferenca_segundos integer,
  gravado_em timestamptz NOT NULL DEFAULT now(),
  gravado_por text NOT NULL DEFAULT 'sistema'
);
CREATE UNIQUE INDEX IF NOT EXISTS safrapay_venda_vinculo_link_uq ON public.safrapay_venda_vinculo(link_id);
CREATE TABLE IF NOT EXISTS public.safrapay_venda_saida (
  nsu text PRIMARY KEY REFERENCES public.safrapay_venda(nsu) ON DELETE CASCADE,
  classe text NOT NULL,
  motivo text NOT NULL,
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.safrapay_venda_vinculo, public.safrapay_venda_saida TO authenticated;
GRANT ALL ON public.safrapay_venda_vinculo, public.safrapay_venda_saida TO service_role;
ALTER TABLE public.safrapay_venda_vinculo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safrapay_venda_saida ENABLE ROW LEVEL SECURITY;
CREATE POLICY "financeiro lê vínculo safrapay" ON public.safrapay_venda_vinculo FOR SELECT TO authenticated
  USING (public.tem_permissao('tela.fin_orfaos_entrada', auth.uid()) OR public.usuario_tem_acao('acao.fin_conciliar', auth.uid()));
CREATE POLICY "financeiro lê saída safrapay" ON public.safrapay_venda_saida FOR SELECT TO authenticated
  USING (public.tem_permissao('tela.fin_orfaos_entrada', auth.uid()) OR public.usuario_tem_acao('acao.fin_conciliar', auth.uid()));

-- Vínculos por NSU, em ordem de prioridade (dados já gravados, lidos ao vivo).
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_vinculo_nsu(p_nsu text)
RETURNS TABLE(tipo text, pedido_id uuid, titulo_id uuid, origem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH k AS (SELECT public.fn_safrapay_nsu_norm(p_nsu) n)
  SELECT tipo, pedido_id, titulo_id, origem FROM (
    SELECT 1 o, 'pedido' tipo, p.id pedido_id, NULL::uuid titulo_id, 'pedido_nsu_maquininha' origem
      FROM pedidos p, k WHERE k.n IS NOT NULL AND p.cancelado_em IS NULL AND public.fn_safrapay_nsu_norm(p.nsu_maquininha) = k.n
    UNION ALL SELECT 2, 'pedido', c.pedido_id, NULL, 'captura_nsu'
      FROM captura_cartao c, k WHERE k.n IS NOT NULL AND public.fn_safrapay_nsu_norm(c.nsu) = k.n
    UNION ALL SELECT 3, 'titulo', t.pedido_id, t.id, 'titulo_autorizacao'
      FROM titulo_a_receber t, k WHERE k.n IS NOT NULL AND t.status NOT IN ('cancelado','devolvido') AND public.fn_safrapay_nsu_norm(t.autorizacao_cartao) = k.n
    UNION ALL SELECT 4, 'adiantamento', a.pedido_id, NULL, 'adiantamento_nsu'
      FROM adiantamento_cliente a, k WHERE k.n IS NOT NULL AND public.fn_safrapay_nsu_norm(a.safrapay_nsu) = k.n
    UNION ALL SELECT 5, 'link', l.pedido_id, l.titulo_id, 'pagamento_link_nsu'
      FROM pagamento_link l, k WHERE k.n IS NOT NULL AND public.fn_safrapay_nsu_norm(l.nsu) = k.n
    UNION ALL SELECT 6, 'link', r.pedido_id, NULL, 'link_relatorio_nsu'
      FROM safrapay_link_pagamento r, k WHERE k.n IS NOT NULL AND public.fn_safrapay_nsu_norm(r.nsu_transacao) = k.n
  ) x ORDER BY o LIMIT 1
$$;

-- Resolução única: NSU primeiro; depois o vínculo persistido por valor + horário.
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_vinculo(p_nsu text)
RETURNS TABLE(tipo text, pedido_id uuid, titulo_id uuid, origem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT * FROM (
    SELECT * FROM public.fn_safrapay_venda_vinculo_nsu(p_nsu)
    UNION ALL
    SELECT 'link', v.pedido_id, v.titulo_id, v.origem FROM safrapay_venda_vinculo v
     WHERE v.nsu = p_nsu AND NOT EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo_nsu(p_nsu))
  ) x LIMIT 1
$$;

-- Links pagos com mesmo valor (±R$0,01) e pagos em ±10 min da venda, ainda sem dono.
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_links_candidatos(p_nsu text)
RETURNS TABLE(link_id uuid, pedido_id uuid, titulo_id uuid, pago_em timestamptz, valor numeric, diferenca_segundos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT l.id, l.pedido_id, l.titulo_id, l.pago_em, coalesce(l.valor_pago, l.valor),
         abs(extract(epoch FROM public.fn_safrapay_venda_momento(s.data_venda, s.hora) - l.pago_em))::int
    FROM safrapay_venda s JOIN pagamento_link l
      ON l.pago_em IS NOT NULL
     AND abs(coalesce(l.valor_pago, l.valor) - s.valor_bruto) <= 0.01
     AND abs(extract(epoch FROM public.fn_safrapay_venda_momento(s.data_venda, s.hora) - l.pago_em)) <= 600
   WHERE s.nsu = p_nsu AND NOT coalesce(s.eh_teste, false)
     AND NOT EXISTS (SELECT 1 FROM safrapay_venda_vinculo v WHERE v.link_id = l.id AND v.nsu <> p_nsu)
     AND NOT EXISTS (SELECT 1 FROM safrapay_venda o WHERE o.nsu <> p_nsu
                      AND public.fn_safrapay_nsu_norm(o.nsu) = public.fn_safrapay_nsu_norm(l.nsu))
$$;

-- Vendas candidatas de um link (lado inverso do 1 para 1).
CREATE OR REPLACE FUNCTION public.fn_safrapay_link_vendas_candidatas(p_link_id uuid)
RETURNS TABLE(nsu text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT s.nsu FROM pagamento_link l JOIN safrapay_venda s
      ON NOT coalesce(s.eh_teste, false)
     AND abs(coalesce(l.valor_pago, l.valor) - s.valor_bruto) <= 0.01
     AND abs(extract(epoch FROM public.fn_safrapay_venda_momento(s.data_venda, s.hora) - l.pago_em)) <= 600
   WHERE l.id = p_link_id AND l.pago_em IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo_nsu(s.nsu))
     AND NOT EXISTS (SELECT 1 FROM safrapay_venda_vinculo v WHERE v.nsu = s.nsu AND v.link_id <> p_link_id)
$$;

-- Grava o vínculo valor_horario só quando o casamento é 1 para 1 e não há vínculo por NSU.
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_casar_valor_horario(p_nsu text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE c record; n int;
BEGIN
  IF EXISTS (SELECT 1 FROM safrapay_venda_vinculo WHERE nsu = p_nsu)
     OR EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo_nsu(p_nsu)) THEN RETURN false; END IF;
  SELECT count(*) INTO n FROM public.fn_safrapay_venda_links_candidatos(p_nsu);
  IF n <> 1 THEN RETURN false; END IF;
  SELECT * INTO c FROM public.fn_safrapay_venda_links_candidatos(p_nsu);
  IF (SELECT count(*) FROM public.fn_safrapay_link_vendas_candidatas(c.link_id)) <> 1
     OR NOT EXISTS (SELECT 1 FROM public.fn_safrapay_link_vendas_candidatas(c.link_id) x WHERE x.nsu = p_nsu) THEN
    RETURN false;
  END IF;
  INSERT INTO safrapay_venda_vinculo(nsu, origem, link_id, pedido_id, titulo_id, diferenca_segundos)
  VALUES (p_nsu, 'valor_horario', c.link_id, c.pedido_id, c.titulo_id, c.diferenca_segundos)
  ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.trg_fn_safrapay_venda_casar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF NOT coalesce(NEW.eh_teste, false) THEN PERFORM public.fn_safrapay_venda_casar_valor_horario(NEW.nsu); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_safrapay_venda_casar_valor_horario ON public.safrapay_venda;
CREATE TRIGGER trg_safrapay_venda_casar_valor_horario AFTER INSERT OR UPDATE OF valor_bruto, hora, data_venda, eh_teste
  ON public.safrapay_venda FOR EACH ROW EXECUTE FUNCTION public.trg_fn_safrapay_venda_casar();

CREATE OR REPLACE FUNCTION public.trg_fn_pagamento_link_casar_venda() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE s text;
BEGIN
  IF NEW.pago_em IS NULL THEN RETURN NULL; END IF;
  FOR s IN SELECT nsu FROM public.fn_safrapay_link_vendas_candidatas(NEW.id) LOOP
    PERFORM public.fn_safrapay_venda_casar_valor_horario(s);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_pagamento_link_casar_venda ON public.pagamento_link;
CREATE TRIGGER trg_pagamento_link_casar_venda AFTER INSERT OR UPDATE OF pago_em, valor_pago
  ON public.pagamento_link FOR EACH ROW EXECUTE FUNCTION public.trg_fn_pagamento_link_casar_venda();

-- Regra única de sugestão (gaveta da VD e Órfãos): mesmo valor ±R$0,01 e pedido entre venda −3 e +1 dia.
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_compativel(p_valor_venda numeric, p_data_venda date, p_valor_alvo numeric, p_ref timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT abs(round(p_valor_venda, 2) - round(p_valor_alvo, 2)) <= 0.01
     AND (p_ref AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_data_venda - 3 AND p_data_venda + 1
$$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_candidatos(p_nsu text)
RETURNS TABLE(tipo text, pedido_id uuid, titulo_id uuid, rotulo text, cliente text, valor numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE s record; p record; a jsonb;
BEGIN
  SELECT * INTO s FROM safrapay_venda WHERE nsu = p_nsu;
  IF NOT FOUND THEN RETURN; END IF;
  FOR p IN SELECT pe.id, pe.id_externo, pe.recebido_em, pe.cliente_nome_snapshot FROM pedidos pe
             JOIN regras_pagamento_pedido r ON r.id = pe.regra_pagamento_id
            WHERE pe.origem = 'venda_direta' AND r.codigo = 'cartao_maquininha' AND pe.cancelado_em IS NULL
              AND pe.estagio = 'aguardando_pagamento'
              AND (pe.recebido_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN s.data_venda - 3 AND s.data_venda + 1 LOOP
    a := public.fn_vd_maquininha_avaliar(p.id);
    IF a->>'situacao' = 'sem_nsu' AND public.fn_safrapay_venda_compativel(s.valor_bruto, s.data_venda, (a->>'valor_a_pagar')::numeric, p.recebido_em) THEN
      tipo := 'pedido'; pedido_id := p.id; titulo_id := NULL; rotulo := p.id_externo; cliente := p.cliente_nome_snapshot; valor := (a->>'valor_a_pagar')::numeric;
      RETURN NEXT;
    END IF;
  END LOOP;
  RETURN QUERY
    SELECT 'titulo', t.pedido_id, t.id, coalesce(pe.id_externo || ' · ', '') || 'título ' || t.numero_titulo,
           coalesce(pc.nome_fantasia, pc.razao_social, pe.cliente_nome_snapshot), t.valor_atual
      FROM titulo_a_receber t LEFT JOIN pedidos pe ON pe.id = t.pedido_id
      LEFT JOIN parceiros_comerciais pc ON pc.id = coalesce(t.parceiro_id, pe.parceiro_id)
     WHERE t.tipo_pagamento = 'cartao' AND t.status = 'aberto' AND t.autorizacao_cartao IS NULL
       AND public.fn_safrapay_venda_compativel(s.valor_bruto, s.data_venda, t.valor_atual, coalesce(pe.recebido_em, t.data_criacao::timestamptz));
END $$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_vendas_orfas()
RETURNS TABLE(nsu text, data_hora timestamptz, data_venda date, dias_em_aberto int, modalidade text, produto text, parcelas int,
  valor_bruto numeric, valor_liquido numeric, terminal text, autorizacao text, n_candidatos int, candidatos jsonb, links_ambiguos jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.tem_permissao('tela.fin_orfaos_entrada', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissao para Órfãos.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT s.nsu, public.fn_safrapay_venda_momento(s.data_venda, s.hora), s.data_venda,
         ((now() AT TIME ZONE 'America/Sao_Paulo')::date - s.data_venda)::int,
         s.modalidade, s.produto, s.parcelas, s.valor_bruto, s.valor_liquido, s.terminal, s.autorizacao,
         coalesce(jsonb_array_length(c.j), 0), coalesce(c.j, '[]'::jsonb), coalesce(l.j, '[]'::jsonb)
    FROM safrapay_venda s
    LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(x)) j FROM public.fn_safrapay_venda_candidatos(s.nsu) x) c ON true
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('link_id', x.link_id, 'pedido', pe.id_externo, 'pago_em', x.pago_em, 'valor', x.valor))
                         j FROM public.fn_safrapay_venda_links_candidatos(s.nsu) x LEFT JOIN pedidos pe ON pe.id = x.pedido_id) l ON true
   WHERE NOT coalesce(s.eh_teste, false)
     AND s.data_venda <= (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1
     AND NOT EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo(s.nsu))
     AND NOT EXISTS (SELECT 1 FROM safrapay_venda_saida x WHERE x.nsu = s.nsu)
   ORDER BY s.data_venda DESC, s.hora DESC;
END $$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_buscar_destino(p_termo text)
RETURNS TABLE(tipo text, pedido_id uuid, titulo_id uuid, rotulo text, cliente text, documento text, valor numeric, estagio text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE t text := btrim(coalesce(p_termo, '')); d text := regexp_replace(coalesce(p_termo, ''), '\D', '', 'g');
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.tem_permissao('tela.fin_orfaos_entrada', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissao para Órfãos.' USING ERRCODE = '42501';
  END IF;
  IF length(t) < 2 THEN RETURN; END IF;
  RETURN QUERY
  (SELECT 'pedido'::text, pe.id, NULL::uuid, pe.id_externo, coalesce(pc.nome_fantasia, pc.razao_social, pe.cliente_nome_snapshot),
          coalesce(pc.cnpj, pc.cpf), pe.valor_bruto, pe.estagio::text
     FROM pedidos pe LEFT JOIN parceiros_comerciais pc ON pc.id = pe.parceiro_id
    WHERE pe.cancelado_em IS NULL AND pe.estagio = 'aguardando_pagamento' AND pe.nsu_maquininha IS NULL
      AND (pe.id_externo ILIKE '%' || t || '%' OR pe.cliente_nome_snapshot ILIKE '%' || t || '%'
           OR pc.razao_social ILIKE '%' || t || '%' OR pc.nome_fantasia ILIKE '%' || t || '%'
           OR (length(d) >= 5 AND regexp_replace(coalesce(pc.cnpj, pc.cpf, ''), '\D', '', 'g') LIKE '%' || d || '%'))
    ORDER BY pe.recebido_em DESC LIMIT 20)
  UNION ALL
  (SELECT 'titulo', tt.pedido_id, tt.id, coalesce(pe.id_externo || ' · ', '') || 'título ' || tt.numero_titulo,
          coalesce(pc.nome_fantasia, pc.razao_social, pe.cliente_nome_snapshot), coalesce(pc.cnpj, pc.cpf), tt.valor_atual, tt.status::text
     FROM titulo_a_receber tt LEFT JOIN pedidos pe ON pe.id = tt.pedido_id
     LEFT JOIN parceiros_comerciais pc ON pc.id = coalesce(tt.parceiro_id, pe.parceiro_id)
    WHERE tt.tipo_pagamento = 'cartao' AND tt.status = 'aberto' AND tt.autorizacao_cartao IS NULL
      AND (tt.numero_titulo::text ILIKE '%' || t || '%' OR pe.id_externo ILIKE '%' || t || '%'
           OR pc.razao_social ILIKE '%' || t || '%' OR pc.nome_fantasia ILIKE '%' || t || '%'
           OR (length(d) >= 5 AND regexp_replace(coalesce(pc.cnpj, pc.cpf, ''), '\D', '', 'g') LIKE '%' || d || '%'))
    LIMIT 20);
END $$;

-- Atribuir: grava o NSU e confirma pela porta existente de cada caso.
CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_atribuir(p_nsu text, p_pedido_id uuid DEFAULT NULL, p_titulo_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' SET lock_timeout TO '3s' AS $$
DECLARE s record; p record; t record; r jsonb; v_porta text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessao obrigatoria.'; END IF;
  IF NOT (usuario_tem_acao('acao.pedido_dinheiro') OR usuario_tem_acao('acao.cobranca_receber')) THEN
    RAISE EXCEPTION 'Sem permissao (acao.pedido_dinheiro ou acao.cobranca_receber).' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM safrapay_venda WHERE nsu = p_nsu FOR UPDATE;
  IF NOT FOUND OR coalesce(s.eh_teste, false) THEN RAISE EXCEPTION 'Venda Safrapay % não encontrada.', p_nsu; END IF;
  IF EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo(p_nsu)) THEN RAISE EXCEPTION 'Esta venda já tem vínculo.'; END IF;
  IF EXISTS (SELECT 1 FROM safrapay_venda_saida WHERE nsu = p_nsu) THEN RAISE EXCEPTION 'Esta venda já saiu da fila como não recebível.'; END IF;
  IF (p_pedido_id IS NULL) = (p_titulo_id IS NULL) THEN RAISE EXCEPTION 'Escolha um pedido ou um título.'; END IF;

  IF p_titulo_id IS NOT NULL THEN
    SELECT * INTO t FROM titulo_a_receber WHERE id = p_titulo_id FOR UPDATE;
    IF NOT FOUND OR t.tipo_pagamento <> 'cartao' OR t.status <> 'aberto' THEN RAISE EXCEPTION 'Título de cartão em aberto não encontrado.'; END IF;
    IF t.autorizacao_cartao IS NOT NULL THEN RAISE EXCEPTION 'O título já tem autorização %.', t.autorizacao_cartao; END IF;
    UPDATE titulo_a_receber SET autorizacao_cartao = s.nsu, updated_at = now() WHERE id = p_titulo_id;
    v_porta := 'titulo_autorizacao';
  ELSE
    SELECT pe.*, rp.codigo regra INTO p FROM pedidos pe LEFT JOIN regras_pagamento_pedido rp ON rp.id = pe.regra_pagamento_id WHERE pe.id = p_pedido_id;
    IF NOT FOUND OR p.cancelado_em IS NOT NULL THEN RAISE EXCEPTION 'Pedido não encontrado ou cancelado.'; END IF;
    IF p.origem = 'venda_direta' AND p.regra = 'cartao_maquininha' THEN
      r := public.fn_vd_confirmar_com_safrapay(p_pedido_id, s.nsu);
      v_porta := 'vd_maquininha';
    ELSE
      r := public.fn_confirmar_captura_cartao(p_pedido_id, s.valor_bruto, s.nsu, s.parcelas,
             public.fn_safrapay_venda_momento(s.data_venda, s.hora), NULL, NULL, s.produto, 'Atribuído em Órfãos (venda Safrapay ' || s.nsu || ')');
      v_porta := 'captura_cartao';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo(p_nsu)) THEN
    RAISE EXCEPTION 'A confirmação não gravou o NSU %; nada foi alterado.', p_nsu;
  END IF;
  RETURN jsonb_build_object('ok', true, 'porta', v_porta, 'resultado', r);
END $$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_nao_recebivel(p_nsu text, p_classe text, p_motivo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE v_nome text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT usuario_tem_acao('acao.fin_conciliar') THEN
    RAISE EXCEPTION 'Sem permissao (acao.fin_conciliar). Concessao e feita no Console de Acesso.';
  END IF;
  IF p_motivo IS NULL OR length(btrim(p_motivo)) < 5 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe o motivo (mínimo 5 caracteres).'); END IF;
  SELECT nome INTO v_nome FROM movimentacao_classe WHERE codigo = p_classe AND ativo AND saida_orfao;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Classe não permitida para esta saída.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM safrapay_venda WHERE nsu = p_nsu AND NOT coalesce(eh_teste, false)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Venda Safrapay não encontrada.'); END IF;
  IF EXISTS (SELECT 1 FROM public.fn_safrapay_venda_vinculo(p_nsu)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta venda já tem vínculo.'); END IF;
  INSERT INTO safrapay_venda_saida(nsu, classe, motivo, criado_por) VALUES (p_nsu, p_classe, btrim(p_motivo), auth.uid());
  RETURN jsonb_build_object('ok', true, 'classe_nome', v_nome);
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok', false, 'erro', 'Esta venda já saiu da fila.');
END $$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_venda_nao_recebivel_desfazer(p_nsu text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT usuario_tem_acao('acao.fin_conciliar') THEN
    RAISE EXCEPTION 'Sem permissao (acao.fin_conciliar).';
  END IF;
  DELETE FROM safrapay_venda_saida WHERE nsu = p_nsu;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Saída não encontrada.'); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.fn_safrapay_vendas_saidas()
RETURNS TABLE(nsu text, data_venda date, valor_bruto numeric, modalidade text, classe text, classe_nome text, motivo text, resolvido_em timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.tem_permissao('tela.fin_orfaos_entrada', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissao para Órfãos.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT x.nsu, s.data_venda, s.valor_bruto, s.modalidade, x.classe, coalesce(m.nome, x.classe), x.motivo, x.criado_em
    FROM safrapay_venda_saida x JOIN safrapay_venda s ON s.nsu = x.nsu LEFT JOIN movimentacao_classe m ON m.codigo = x.classe
   ORDER BY x.criado_em DESC;
END $$;

-- Gaveta da VD passa a usar a mesma regra de compatibilidade e ignora vendas já vinculadas por valor + horário.
CREATE OR REPLACE FUNCTION public.fn_vd_maquininha_safrapay_lista(p_pedido_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(pedido_id uuid, id_externo text, situacao text, motivo text, nsu text, data_hora timestamp with time zone, valor_bruto numeric, valor_liquido numeric, produto text, parcelas integer, autorizacao text, terminal text, valor_a_pagar numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_uid uuid := auth.uid(); p record; a jsonb;
BEGIN
  IF v_uid IS NOT NULL AND NOT (public.tem_permissao('tela.venda_direta_novo', v_uid) OR public.tem_permissao('tela.venda_direta_gestao', v_uid)) THEN
    RAISE EXCEPTION 'Sem permissao para Pedidos Site SP.' USING ERRCODE = '42501';
  END IF;
  FOR p IN SELECT pe.id, pe.id_externo, pe.recebido_em FROM pedidos pe JOIN regras_pagamento_pedido r ON r.id = pe.regra_pagamento_id
            WHERE pe.origem = 'venda_direta' AND r.codigo = 'cartao_maquininha' AND pe.cancelado_em IS NULL
              AND pe.estagio = 'aguardando_pagamento' AND (p_pedido_id IS NULL OR pe.id = p_pedido_id) LOOP
    a := public.fn_vd_maquininha_avaliar(p.id);
    IF a->>'situacao' = 'sem_nsu' THEN
      RETURN QUERY
        SELECT p.id, p.id_externo, 'sugestao'::text, NULL::text, s.nsu, public.fn_safrapay_venda_momento(s.data_venda, s.hora),
               s.valor_bruto, s.valor_liquido, s.produto, s.parcelas, s.autorizacao, s.terminal, (a->>'valor_a_pagar')::numeric
          FROM safrapay_venda s
         WHERE NOT coalesce(s.eh_teste, false)
           AND public.fn_safrapay_venda_compativel(s.valor_bruto, s.data_venda, (a->>'valor_a_pagar')::numeric, p.recebido_em)
           AND public.fn_safrapay_nsu_dono(s.nsu, p.id) IS NULL
           AND NOT EXISTS (SELECT 1 FROM safrapay_venda_vinculo vv WHERE vv.nsu = s.nsu)
           AND NOT EXISTS (SELECT 1 FROM safrapay_venda_saida vs WHERE vs.nsu = s.nsu)
         ORDER BY s.data_venda, s.hora;
    ELSIF a->>'situacao' IN ('nsu_duplicado', 'valor_diverge', 'confirmavel', 'nsu_sem_venda') THEN
      RETURN QUERY SELECT p.id, p.id_externo, a->>'situacao', a->>'motivo', coalesce(a->'venda'->>'nsu', a->>'nsu'),
        (a->'venda'->>'data_hora')::timestamptz, (a->'venda'->>'valor_bruto')::numeric, (a->'venda'->>'valor_liquido')::numeric,
        a->'venda'->>'produto', (a->'venda'->>'parcelas')::int, a->'venda'->>'autorizacao', a->'venda'->>'terminal',
        (a->>'valor_a_pagar')::numeric;
    END IF;
  END LOOP;
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_safrapay_venda_casar_valor_horario(text), public.trg_fn_safrapay_venda_casar(), public.trg_fn_pagamento_link_casar_venda() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_safrapay_vendas_orfas(), public.fn_safrapay_venda_buscar_destino(text), public.fn_safrapay_venda_atribuir(text, uuid, uuid),
  public.fn_safrapay_venda_nao_recebivel(text, text, text), public.fn_safrapay_venda_nao_recebivel_desfazer(text), public.fn_safrapay_vendas_saidas(),
  public.fn_safrapay_venda_vinculo(text), public.fn_safrapay_venda_vinculo_nsu(text), public.fn_safrapay_venda_candidatos(text),
  public.fn_safrapay_venda_links_candidatos(text), public.fn_safrapay_link_vendas_candidatas(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_safrapay_vendas_orfas(), public.fn_safrapay_venda_buscar_destino(text), public.fn_safrapay_venda_atribuir(text, uuid, uuid),
  public.fn_safrapay_venda_nao_recebivel(text, text, text), public.fn_safrapay_venda_nao_recebivel_desfazer(text), public.fn_safrapay_vendas_saidas(),
  public.fn_safrapay_venda_vinculo(text), public.fn_safrapay_venda_candidatos(text) TO authenticated;

-- Backfill: grava os vínculos 1 para 1 das vendas históricas.
DO $$ DECLARE s text; BEGIN
  FOR s IN SELECT nsu FROM public.safrapay_venda WHERE NOT coalesce(eh_teste, false) ORDER BY data_venda, hora LOOP
    PERFORM public.fn_safrapay_venda_casar_valor_horario(s);
  END LOOP;
END $$;