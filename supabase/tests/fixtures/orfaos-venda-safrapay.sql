CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
SET test.uid='10000000-0000-0000-0000-000000000001';
CREATE FUNCTION usuario_tem_acao(text, uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION tem_permissao(text, uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION fn_safrapay_venda_momento(p_data date, p_hora text) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
  SELECT (p_data + coalesce(nullif(replace(coalesce(p_hora, ''), '.', ':'), '')::time, time '00:00')) AT TIME ZONE 'America/Sao_Paulo' $$;
CREATE TABLE safrapay_venda(nsu text PRIMARY KEY, data_venda date, hora text, modalidade text, produto text, parcelas int,
  valor_bruto numeric, valor_liquido numeric, terminal text, autorizacao text, eh_teste boolean DEFAULT false);
CREATE TABLE regras_pagamento_pedido(id uuid PRIMARY KEY, codigo text);
CREATE TABLE parceiros_comerciais(id uuid PRIMARY KEY, razao_social text, nome_fantasia text, cnpj text, cpf text);
CREATE TABLE pedidos(id uuid PRIMARY KEY, id_externo text, origem text, regra_pagamento_id uuid, estagio text, recebido_em timestamptz,
  cancelado_em timestamptz, nsu_maquininha text, cliente_nome_snapshot text, parceiro_id uuid, valor_bruto numeric);
CREATE TABLE captura_cartao(id uuid DEFAULT gen_random_uuid(), pedido_id uuid, nsu text);
CREATE TABLE titulo_a_receber(id uuid PRIMARY KEY, numero_titulo text, pedido_id uuid, parceiro_id uuid, tipo_pagamento text, status text,
  autorizacao_cartao text, valor_atual numeric, data_criacao timestamptz, updated_at timestamptz);
CREATE TABLE adiantamento_cliente(id uuid DEFAULT gen_random_uuid(), pedido_id uuid, safrapay_nsu text);
CREATE TABLE pagamento_link(id uuid PRIMARY KEY, pedido_id uuid, titulo_id uuid, valor numeric, valor_pago numeric, pago_em timestamptz, nsu text);
CREATE TABLE safrapay_link_pagamento(id uuid DEFAULT gen_random_uuid(), pedido_id uuid, nsu_transacao text);
CREATE TABLE movimentacao_classe(codigo text PRIMARY KEY, nome text, ativo boolean, saida_orfao boolean);
INSERT INTO movimentacao_classe VALUES ('outro_classificado','Outro classificado',true,true);
INSERT INTO regras_pagamento_pedido VALUES ('00000000-0000-0000-0000-0000000000aa','cartao_maquininha');
CREATE FUNCTION fn_safrapay_nsu_dono(p_nsu text, p_pedido_id uuid) RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
-- Porta existente simulada: avalia pedido sem NSU e confirma gravando o NSU.
CREATE FUNCTION fn_vd_maquininha_avaliar(p uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('situacao', CASE WHEN nsu_maquininha IS NULL THEN 'sem_nsu' ELSE 'confirmado' END, 'valor_a_pagar', valor_bruto) FROM pedidos WHERE id = p $$;
CREATE FUNCTION fn_vd_confirmar_com_safrapay(p_pedido_id uuid, p_nsu text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN UPDATE pedidos SET nsu_maquininha = p_nsu, estagio = 'pago' WHERE id = p_pedido_id; RETURN jsonb_build_object('confirmado', true); END $$;
CREATE FUNCTION fn_confirmar_captura_cartao(uuid, numeric, text, integer, timestamptz, uuid, uuid, text, text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN INSERT INTO captura_cartao(pedido_id, nsu) VALUES ($1, $3); RETURN jsonb_build_object('ok', true); END $$;
GRANT USAGE ON SCHEMA public TO authenticated;
