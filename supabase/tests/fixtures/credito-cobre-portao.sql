CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '00000000-0000-0000-0000-000000000009'::uuid; $$;
CREATE FUNCTION public.usuario_tem_acao(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('test.permitido',true),'sim')='sim'; $$;
CREATE TABLE public.pedidos(id uuid PRIMARY KEY,parceiro_id uuid,id_externo text,valor_liquido numeric,estagio text);
CREATE TABLE public.haver_cliente(id uuid PRIMARY KEY,parceiro_id uuid,status text,saldo numeric,origem text,origem_pedido_id uuid,updated_at timestamptz);
CREATE TABLE public.haver_aplicacao(id uuid DEFAULT gen_random_uuid(),haver_id uuid,pedido_id uuid,valor_aplicado numeric,created_by uuid);
CREATE TABLE public.adiantamento_cliente(id uuid DEFAULT gen_random_uuid(),parceiro_id uuid,pedido_id uuid,origem text,origem_haver_id uuid,forma_pagamento text,valor numeric,saldo numeric,status text,recebido_em timestamptz,descricao text,created_by uuid);
CREATE TABLE public.provisao_recebimento(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pedido_id uuid,numero_parcela integer,total_parcelas integer,valor numeric,data_prevista date,tipo_pagamento text,eh_entrada boolean,condicao_pagamento text,status text,created_by uuid,eh_portao boolean DEFAULT false,pago_em timestamptz);
CREATE TABLE public.pedido_portao(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pedido_id uuid,status text,updated_at timestamptz);
CREATE TABLE public.pagamento_link(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pedido_id uuid,status text,erro text);
CREATE TABLE public.pedido_eventos(pedido_id uuid,tipo_evento text,descricao text,operador_id uuid,automatico boolean,metadata jsonb);
-- Double local da porta oficial: reproduz a trava do bug e registra a descida,
-- sem executar integrações ou escrever em pedidos reais.
CREATE FUNCTION public.fn_pedido_descer_apos_pagamento(p_id uuid,p_destino text,p_motivo text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.pedido_portao WHERE pedido_id=p_id AND status='provisorio') THEN
  RAISE EXCEPTION 'portão ainda provisório (pagamento não confirmado)';
 END IF;
 UPDATE public.pedidos SET estagio='descendo_bling' WHERE id=p_id;
END; $$;
