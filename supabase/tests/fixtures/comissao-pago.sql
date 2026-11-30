CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE vendedores(id uuid PRIMARY KEY, nome_exibicao text,email_contato text,parceiro_comercial_id uuid);
CREATE TABLE contas_pagar_receber(id uuid PRIMARY KEY,status text,pago_em timestamptz,data_pagamento date,movimentacao_bancaria_id uuid);
CREATE TABLE comissao_extrato(id uuid PRIMARY KEY,vendedor_id uuid,competencia date,competencia_apuracao date,valor_total numeric,pagar_ate date,enviado_em timestamptz,enviado_para text,cpr_id uuid,transportado_para_extrato_id uuid,snapshot_identidade jsonb);
CREATE TABLE comissao_documento_fiscal(id uuid,extrato_id uuid,tipo_documento text,numero text,valor numeric,status text,enviado_em timestamptz,origem text,arquivo_path text);
CREATE TABLE movimentacoes_bancarias(id uuid PRIMARY KEY,conta_pagar_id uuid,pg_em date,data_transacao date,tipo text,conciliado boolean);
CREATE TABLE pagamento_alocacao(conta_pagar_receber_id uuid,movimentacao_bancaria_id uuid,valor numeric);
CREATE TABLE extrato_pagamento_item(movimentacao_id uuid,data_pagamento date,paga boolean);
CREATE VIEW vw_comissao_extrato_anterior_aberto AS SELECT e.id AS extrato_id,a.id AS anterior_extrato_id FROM comissao_extrato e JOIN comissao_extrato a ON a.vendedor_id=e.vendedor_id AND a.competencia<e.competencia LEFT JOIN contas_pagar_receber cpr ON cpr.id=a.cpr_id WHERE COALESCE(cpr.status,'') <> 'pago';
CREATE FUNCTION fn_portal_extratos(p_sessao text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
BEGIN
 RETURN (SELECT jsonb_agg(jsonb_build_object('extrato_id',e.id,
 'pago', cpr.status = 'pago', 'pago_em', cpr.pago_em))
 FROM comissao_extrato e LEFT JOIN contas_pagar_receber cpr ON cpr.id = e.cpr_id
 WHERE e.vendedor_id=p_sessao::uuid);
END; $function$;