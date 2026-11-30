SET LOCAL lock_timeout = '3s';

ALTER TABLE public.comissao_extrato ADD COLUMN IF NOT EXISTS ultimo_lembrete_em timestamptz;

CREATE OR REPLACE FUNCTION public.fn_comissao_fila_estado(p_enviado boolean, p_documento_status text, p_contraparte boolean, p_cpr_id uuid, p_enviar_ate date, p_documento_ate date, p_pagar_ate date, p_hoje date)
RETURNS TABLE(fase text, fase_rotulo text, fase_ordem integer, prazo date, dias_atraso integer, pendencia text, responsavel text, acao text)
LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog AS $fn$
WITH etapa AS (
 SELECT CASE WHEN p_cpr_id IS NOT NULL THEN 6
 WHEN p_documento_status='conferido' AND NOT coalesce(p_contraparte,false) THEN 4
 WHEN p_documento_status='conferido' THEN 5
 WHEN p_documento_status IN ('recebido','divergente') THEN 3
 WHEN p_enviado THEN 2 ELSE 1 END AS n
), base AS (
 SELECT n, CASE n WHEN 1 THEN p_enviar_ate WHEN 2 THEN p_documento_ate WHEN 3 THEN p_documento_ate ELSE p_pagar_ate END AS limite FROM etapa
)
SELECT (ARRAY['fechado','aguardando_documento','documento_divergente','documento_conferido_sem_contraparte','pronto_para_titulo','titulo_aberto'])[n],
 (ARRAY['Fechado','Aguardando documento','Documento aguardando decisão','NF conferida · sem contraparte','Pronto para gerar título','Título aberto'])[n], n, limite,
 greatest(0,p_hoje-limite),
 CASE n WHEN 1 THEN CASE WHEN p_hoje>limite THEN 'Extrato não enviado e o prazo do dia 5 passou.' ELSE 'Enviar o extrato ao representante até o dia 5.' END
 WHEN 2 THEN CASE WHEN p_hoje>limite THEN 'Representante não enviou a NF/RPA e o prazo do dia 10 passou.' ELSE 'Aguardar a NF/RPA do representante até o dia 10.' END
 WHEN 3 THEN 'Documento recebido ou divergente: o Financeiro precisa decidir.'
 WHEN 4 THEN 'NF conferida, mas falta vincular a contraparte para gerar o título.'
 WHEN 5 THEN 'NF conferida e contraparte vinculada: pronto para gerar o título a pagar.'
 WHEN 6 THEN CASE WHEN p_hoje>limite THEN 'Título de comissão vencido sem pagamento.' ELSE 'Título aberto: aguardar o pagamento até o prazo.' END END,
 (ARRAY['financeiro','representante','financeiro','adm','sistema','financeiro'])[n],
 CASE n WHEN 1 THEN 'enviar_email' WHEN 2 THEN CASE WHEN p_hoje>limite THEN 'reenviar_email' ELSE 'nenhuma' END
 WHEN 3 THEN 'decidir_documento' WHEN 4 THEN 'vincular_contraparte' WHEN 5 THEN 'gerar_titulo' WHEN 6 THEN 'pagar' END
FROM base;
$fn$;
REVOKE ALL ON FUNCTION public.fn_comissao_fila_estado(boolean,text,boolean,uuid,date,date,date,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_comissao_fila_estado(boolean,text,boolean,uuid,date,date,date,date) TO authenticated, service_role;

CREATE OR REPLACE VIEW public.vw_comissao_extrato_ciclo AS
SELECT e.id AS extrato_id, e.vendedor_id, v.nome_exibicao AS representante, v.email_contato,
 e.competencia,e.valor_total,e.pagar_ate,(e.competencia+interval '4 days')::date AS enviar_ate,
 (e.competencia+interval '9 days')::date AS documento_ate,e.enviado_em,e.enviado_para,
 df.id AS documento_id,df.tipo_documento,df.numero AS documento_numero,df.valor AS documento_valor,
 df.status AS documento_status,df.enviado_em AS documento_enviado_em,df.origem AS documento_origem,df.arquivo_path AS documento_arquivo,
 e.cpr_id,cpr.status AS cpr_status,cpr.pago_em,v.parceiro_comercial_id IS NOT NULL AS tem_contraparte,
 CASE WHEN e.transportado_para_extrato_id IS NOT NULL THEN '7_transportado'
 WHEN cpr.status='pago' THEN '6_pago' WHEN e.cpr_id IS NOT NULL THEN '5_titulo_gerado'
 WHEN df.status='conferido' THEN '4_documento_conferido' WHEN df.status='divergente' THEN '3b_documento_divergente'
 WHEN df.status='recebido' THEN '3_documento_recebido' WHEN e.enviado_em IS NOT NULL THEN '2_enviado'
 WHEN e.valor_total=0 THEN '0_zerado' ELSE '1_fechado' END AS etapa,
 CASE WHEN e.transportado_para_extrato_id IS NOT NULL OR cpr.status='pago' OR cpr.pago_em IS NOT NULL OR e.valor_total=0 THEN NULL::text
 ELSE f.pendencia END AS pendencia,
 e.transportado_para_extrato_id,
 (SELECT et.competencia FROM public.comissao_extrato et WHERE et.id=e.transportado_para_extrato_id) AS transportado_para_competencia,
 coalesce((e.snapshot_identidade->>'saldo_anterior')::numeric,0) AS saldo_anterior,
 e.competencia_apuracao,
 (SELECT et.competencia_apuracao FROM public.comissao_extrato et WHERE et.id=e.transportado_para_extrato_id) AS transportado_para_competencia_apuracao
FROM public.comissao_extrato e JOIN public.vendedores v ON v.id=e.vendedor_id
LEFT JOIN LATERAL (SELECT x.* FROM public.comissao_documento_fiscal x WHERE x.extrato_id=e.id AND x.status<>'substituido' ORDER BY x.enviado_em DESC LIMIT 1) df ON true
LEFT JOIN public.contas_pagar_receber cpr ON cpr.id=e.cpr_id
CROSS JOIN LATERAL public.fn_comissao_fila_estado(e.enviado_em IS NOT NULL,df.status,v.parceiro_comercial_id IS NOT NULL,e.cpr_id,
 (e.competencia+interval '4 days')::date,(e.competencia+interval '9 days')::date,e.pagar_ate,(now() AT TIME ZONE 'America/Sao_Paulo')::date) f;

CREATE OR REPLACE VIEW public.vw_comissao_fila WITH (security_invoker=true) AS
SELECT c.extrato_id,c.vendedor_id,c.representante,c.competencia,c.competencia_apuracao,c.valor_total,
 f.fase,f.fase_rotulo,f.fase_ordem,f.prazo,f.dias_atraso,
 CASE WHEN c.valor_total=0 THEN 'Extrato zerado: não há título a pagar.' ELSE f.pendencia END AS pendencia,
 f.responsavel,CASE WHEN c.valor_total=0 THEN 'nenhuma' ELSE f.acao END AS acao,
 c.tem_contraparte,c.documento_status,c.cpr_id,c.cpr_status,
 '/comercial/comissoes?aba=fila&extrato='||c.extrato_id::text AS rota_detalhe
FROM public.vw_comissao_extrato_ciclo c
CROSS JOIN LATERAL public.fn_comissao_fila_estado(c.enviado_em IS NOT NULL,c.documento_status,c.tem_contraparte,c.cpr_id,c.enviar_ate,c.documento_ate,c.pagar_ate,(now() AT TIME ZONE 'America/Sao_Paulo')::date) f
WHERE c.transportado_para_extrato_id IS NULL AND c.pago_em IS NULL AND c.cpr_status IS DISTINCT FROM 'pago';
GRANT SELECT ON public.vw_comissao_fila TO authenticated,service_role;
CREATE OR REPLACE VIEW public.vw_comissao_fila_contagem WITH (security_invoker=true) AS SELECT count(*) AS count,min(prazo) AS mais_antigo FROM public.vw_comissao_fila;
CREATE OR REPLACE VIEW public.vw_fila_comissao_representante WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE fase_ordem=2 AND dias_atraso>0;
CREATE OR REPLACE VIEW public.vw_fila_comissao_adm WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE fase_ordem=4;
CREATE OR REPLACE VIEW public.vw_fila_comissao_financeiro WITH (security_invoker=true) AS SELECT f.*,prazo AS desde FROM public.vw_comissao_fila f WHERE fase_ordem IN (1,3) OR (fase_ordem=6 AND dias_atraso>0);
GRANT SELECT ON public.vw_comissao_fila_contagem,public.vw_fila_comissao_representante,public.vw_fila_comissao_adm,public.vw_fila_comissao_financeiro TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_comissao_documento_automatizar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog SET lock_timeout='3s' AS $fn$
DECLARE r jsonb; v record; assunto uuid; variacao uuid; grupo uuid;
BEGIN
 IF NEW.status<>'conferido' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF; END IF;
 r:=public.fn_comissao_gerar_cpr(NEW.extrato_id);
 IF (r->>'ok')::boolean IS TRUE THEN RETURN NEW; END IF;
 SELECT ven.nome_exibicao,ven.parceiro_comercial_id,e.competencia_apuracao,e.transportado_para_extrato_id,e.valor_total,e.cpr_id
 INTO v FROM public.comissao_extrato e JOIN public.vendedores ven ON ven.id=e.vendedor_id WHERE e.id=NEW.extrato_id;
 IF NOT FOUND OR v.parceiro_comercial_id IS NOT NULL OR v.transportado_para_extrato_id IS NOT NULL OR v.valor_total=0 OR v.cpr_id IS NOT NULL OR coalesce(r->>'erro','') NOT LIKE 'BLOQUEADO:%nao tem contraparte%' THEN
  RAISE EXCEPTION 'Automação de comissão: %',coalesce(r->>'erro',r::text);
 END IF;
 -- fn_comissao_gerar_cpr mantém o lock do extrato até o fim: chamado e título são idempotentes sob concorrência.
 IF EXISTS(SELECT 1 FROM public.chamado WHERE entidade_ref='comissao_extrato:'||NEW.extrato_id::text AND status NOT IN ('resolvido','fechado','cancelado')) THEN RETURN NEW; END IF;
 SELECT id INTO grupo FROM public.chamado_fila WHERE codigo='pagamento_cobranca' AND ativo;
 IF grupo IS NULL THEN RAISE EXCEPTION 'Grupo Pagamento & Cobrança não disponível para o chamado de comissão.'; END IF;
 -- Cadastro em cascata apenas na ocorrência: nenhum seed adicional nem backfill nesta migration.
 INSERT INTO public.demanda_assunto(codigo,nome,descricao,cadeira_id,camada_esperada,fila_id,entidade_tipo_exigida,ordem)
 VALUES('comissao_representante_sem_contraparte','Representante sem contraparte','NF de comissão conferida sem parceiro comercial vinculado.','032c6b08-85ef-4cee-a628-e0c3a0210951','C1',grupo,'pessoa',0)
 ON CONFLICT(codigo) DO NOTHING;
 SELECT id INTO assunto FROM public.demanda_assunto WHERE codigo='comissao_representante_sem_contraparte' AND ativo AND cadeira_id='032c6b08-85ef-4cee-a628-e0c3a0210951' AND fila_id=grupo;
 IF assunto IS NULL THEN RAISE EXCEPTION 'Assunto Representante sem contraparte indisponível ou com responsável divergente.'; END IF;
 INSERT INTO public.demanda_assunto_variacao(assunto_id,codigo,nome,descricao,ordem)
 VALUES(assunto,'comissao_extrato_'||NEW.extrato_id::text,v.nome_exibicao||' · '||to_char(v.competencia_apuracao,'MM/YYYY'),'Vincular a contraparte do representante para gerar o título deste extrato.',0)
 ON CONFLICT(codigo) DO NOTHING;
 SELECT id INTO variacao FROM public.demanda_assunto_variacao WHERE codigo='comissao_extrato_'||NEW.extrato_id::text AND assunto_id=assunto AND ativo;
 IF variacao IS NULL THEN RAISE EXCEPTION 'Variação do chamado de comissão não disponível.'; END IF;
 INSERT INTO public.chamado(tipo_legado,tipo,detalhe,criado_por,assunto_id,variacao_id,cadeira_atual_id,camada,status,entidade_tipo,entidade_id,entidade_ref,origem_regra_slug,data_alvo)
 VALUES('outro','requisicao','NF conferida: vincular a contraparte de '||v.nome_exibicao||' · competência '||to_char(v.competencia_apuracao,'MM/YYYY')||' para gerar o título. Extrato '||NEW.extrato_id::text,
 coalesce(NEW.decidido_por,NEW.enviado_por),assunto,variacao,'032c6b08-85ef-4cee-a628-e0c3a0210951','C1','novo','pessoa',NEW.vendedor_id,'comissao_extrato:'||NEW.extrato_id::text,'comissao_sem_contraparte_adm',(SELECT pagar_ate FROM public.comissao_extrato WHERE id=NEW.extrato_id));
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_comissao_documento_automatizar() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_comissao_documento_automatizar() TO service_role;
CREATE OR REPLACE TRIGGER comissao_documento_automatizar AFTER INSERT OR UPDATE OF status ON public.comissao_documento_fiscal FOR EACH ROW EXECUTE FUNCTION public.fn_comissao_documento_automatizar();

INSERT INTO public.tarefas_filas(chave,nome,descricao,departamento_id,fonte_contagem,fonte_tipo,estado,rota,severidade,ativo,coluna_entrada)
VALUES
('comissao_representante_sem_nf','Comissões — NF do representante atrasada','Extrato enviado e o representante não mandou a NF/RPA até o dia 10. O sistema reenvia lembrete; aqui só o que já passou do prazo.','7a2db29d-c7ae-4a9d-81b0-48789dea0e84','vw_fila_comissao_representante','view','pronta','/comercial/comissoes?aba=fila&resp=representante','normal',true,'desde'),
('comissao_sem_contraparte_adm','Comissões — representante sem contraparte','NF conferida, mas o representante não tem parceiro comercial vinculado; o título a pagar não nasce.','032c6b08-85ef-4cee-a628-e0c3a0210951','vw_fila_comissao_adm','view','pronta','/comercial/comissoes?aba=fila&resp=adm','alta',true,'desde'),
('comissao_financeiro_pendente','Comissões — ação do Financeiro','Extrato a enviar (dia 5), documento divergente a decidir ou título de comissão vencido (dia 15).','c752fdfe-cdcc-47ad-9c97-5cb3777efe36','vw_fila_comissao_financeiro','view','pronta','/comercial/comissoes?aba=fila&resp=financeiro','alta',true,'desde')
ON CONFLICT(chave) DO NOTHING;