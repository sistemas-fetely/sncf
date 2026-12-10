SET LOCAL lock_timeout = '3s';

INSERT INTO public.permissoes_catalogo(slug,tipo,pilar,nome_exibicao,descricao,ativo,publica)
SELECT v.slug,v.tipo,'pedidos',v.nome,v.descr,true,false FROM (VALUES
 ('acao.pedido_clonar_vd','acao','Clonar como Venda Direta','Clona um pedido B2C/VD como nova Venda Direta, escolhendo a finalidade (garantia, bonificação ou venda).'),
 ('acao.garantia_registrar_resposta_correios','acao','Garantia: registrar resposta dos Correios','Registra extravio ou entrega confirmada na contestação da garantia.'),
 ('acao.garantia_cliente_recebeu_os_dois','acao','Garantia: cliente recebeu os dois','Registra que o cliente recebeu o original e a reposição.'),
 ('acao.garantia_concluir_recolhimento','acao','Garantia: concluir recolhimento','Conclui o recolhimento do duplicado e abre a devolução sem reembolso.'),
 ('acao.garantia_concluir_indenizacao','acao','Garantia: concluir indenização','Registra indenização recebida ou negada pelos Correios.'),
 ('tela.devolucoes_garantias','tela','Devoluções › Garantias','Aba Garantias de Devoluções: casos de reposição em garantia.')
) v(slug,tipo,nome,descr)
WHERE NOT EXISTS (SELECT 1 FROM public.permissoes_catalogo c WHERE c.slug=v.slug);

INSERT INTO public.grupo_acesso_permissoes(grupo_acesso_id,permissao_id,pode_ver,pode_criar,pode_editar,pode_apagar)
SELECT DISTINCT g.grupo_acesso_id, c.id, true, true, true, false
FROM public.permissoes_catalogo c
JOIN LATERAL (
  SELECT gap.grupo_acesso_id FROM public.grupo_acesso_permissoes gap JOIN public.permissoes_catalogo pc ON pc.id=gap.permissao_id
   WHERE gap.pode_ver AND ((c.slug='acao.pedido_clonar_vd' AND pc.slug='tela.venda_direta_novo')
      OR (c.slug<>'acao.pedido_clonar_vd' AND pc.slug='tela.devolucoes'))
  UNION
  SELECT ga.id FROM public.grupos_acesso ga WHERE c.slug<>'acao.pedido_clonar_vd' AND ga.nome IN ('Financeiro','SOPs','Comercial','Super Admin Fetely')
) g ON true
WHERE c.slug IN ('acao.pedido_clonar_vd','acao.garantia_registrar_resposta_correios','acao.garantia_cliente_recebeu_os_dois','acao.garantia_concluir_recolhimento','acao.garantia_concluir_indenizacao','tela.devolucoes_garantias')
  AND NOT EXISTS (SELECT 1 FROM public.grupo_acesso_permissoes x WHERE x.grupo_acesso_id=g.grupo_acesso_id AND x.permissao_id=c.id);

INSERT INTO public.acao_superficie(rota,arquivo,rotulo,dispara,guarda_atual,risco,permissao_id,origem)
SELECT v.rota,v.arquivo,c.nome_exibicao,v.dispara,'tem_permissao('||c.slug||')',v.risco,c.id,'dev_reposicao_garantia_f2'
FROM (VALUES
 ('acao.pedido_clonar_vd','/pedidos/venda-direta','src/components/pedidos/ClonePedidoVD.tsx','RPC criar_pedido_venda_direta (p_pedido_origem_id, p_finalidade_clone)','MEDIO'),
 ('acao.garantia_registrar_resposta_correios','/devolucoes?aba=garantias','src/components/pedidos/GarantiaPedido.tsx','RPC garantia_registrar_resposta_correios','MEDIO'),
 ('acao.garantia_cliente_recebeu_os_dois','/devolucoes?aba=garantias','src/components/pedidos/GarantiaPedido.tsx','RPC garantia_cliente_recebeu_os_dois','MEDIO'),
 ('acao.garantia_concluir_recolhimento','/devolucoes?aba=garantias','src/components/pedidos/GarantiaPedido.tsx','RPC garantia_concluir_recolhimento','ALTO'),
 ('acao.garantia_concluir_indenizacao','/devolucoes?aba=garantias','src/components/pedidos/GarantiaPedido.tsx','RPC garantia_concluir_indenizacao','ALTO')
) v(slug,rota,arquivo,dispara,risco) JOIN public.permissoes_catalogo c ON c.slug=v.slug
WHERE NOT EXISTS (SELECT 1 FROM public.acao_superficie a WHERE a.permissao_id=c.id AND a.dispara=v.dispara);

DO $do$
DECLARE r record; d text;
  a text := $a$IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Você não está entre as pessoas do processo de Devolução.'; END IF;$a$;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('garantia_registrar_resposta_correios'),('garantia_cliente_recebeu_os_dois'),('garantia_concluir_recolhimento'),('garantia_concluir_indenizacao')) x(f) LOOP
    SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=r.f;
    IF position(a IN d)=0 THEN RAISE EXCEPTION 'âncora sumiu em %', r.f; END IF;
    d := replace(d, a, format($b$IF NOT tem_permissao(%L, auth.uid()) THEN RAISE EXCEPTION 'Sem permissão para esta ação da garantia (%s).'; END IF;$b$, 'acao.'||r.f, 'acao.'||r.f));
    EXECUTE d;
  END LOOP;
END $do$;

CREATE OR REPLACE FUNCTION public.fn_garantia_pode_agir()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  SELECT auth.uid() IS NOT NULL AND (tem_permissao('acao.garantia_registrar_resposta_correios', auth.uid())
    OR tem_permissao('acao.garantia_cliente_recebeu_os_dois', auth.uid()) OR tem_permissao('acao.garantia_concluir_recolhimento', auth.uid())
    OR tem_permissao('acao.garantia_concluir_indenizacao', auth.uid()) OR tem_permissao('tela.devolucoes_garantias', auth.uid()))
$f$;

DO $do$
DECLARE d text; a text := '  IF p_finalidade_clone IS NOT NULL THEN';
BEGIN
  SELECT pg_get_functiondef('public.criar_pedido_venda_direta'::regproc) INTO d;
  IF (length(d)-length(replace(d,a,'')))/length(a) <> 1 THEN RAISE EXCEPTION 'âncora da finalidade não é única'; END IF;
  d := replace(d, a, $n$  IF p_pedido_origem_id IS NOT NULL AND NOT tem_permissao('acao.pedido_clonar_vd', auth.uid()) THEN
    RAISE EXCEPTION 'Sem permissão para clonar pedido como Venda Direta.' USING ERRCODE='42501';
  END IF;
  IF p_finalidade_clone = 'bonificacao' AND EXISTS (SELECT 1 FROM motivos_concessao mc WHERE mc.codigo = coalesce(nullif(btrim(coalesce(p_bonificacao->>'motivo','')),''),'brinde') AND (mc.cobravel_de_terceiro OR mc.responsavel_tipo <> 'interno')) THEN
    RAISE EXCEPTION 'Outra bonificação aceita só motivo interno (brinde, amostra, cortesia). Prejuízo de transporte, avaria ou expedição é Reposição em garantia.' USING ERRCODE='22023';
  END IF;
$n$ || a);
  EXECUTE d;
END $do$;

CREATE OR REPLACE FUNCTION public.garantia_registrar_andamento(p_caso_id uuid, p_texto text, p_retomar_em date DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $f$
DECLARE v_uid uuid := auth.uid(); v_nome text; v_id uuid; g garantia_caso; v_ref text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão não identificada.'; END IF;
  IF NOT fn_garantia_pode_agir() THEN RAISE EXCEPTION 'Sem permissão para registrar andamento da garantia.'; END IF;
  IF coalesce(length(btrim(p_texto)),0) < 3 THEN RAISE EXCEPTION 'Escreva o que aconteceu (mínimo 3 caracteres).'; END IF;
  IF p_retomar_em IS NOT NULL AND p_retomar_em < current_date THEN RAISE EXCEPTION 'A data para voltar a olhar não pode ser no passado.'; END IF;
  SELECT * INTO g FROM garantia_caso WHERE id=p_caso_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caso de garantia não encontrado.'; END IF;
  SELECT coalesce(o.id_externo,'')||' → '||coalesce(r.id_externo,'') INTO v_ref FROM pedidos o, pedidos r WHERE o.id=g.pedido_origem_id AND r.id=g.pedido_reposicao_id;
  SELECT full_name INTO v_nome FROM profiles WHERE user_id=v_uid LIMIT 1;
  INSERT INTO processo_caso_andamento(processo_id,caso_tipo,caso_id,caso_ref,pedido_id,devolucao_id,autor_user_id,autor_nome,texto,retomar_em)
  VALUES ((SELECT id FROM processos WHERE codigo='F-POP-006'),'garantia',g.id,v_ref,g.pedido_origem_id,g.devolucao_id,v_uid,coalesce(v_nome,'Usuário'),btrim(p_texto),p_retomar_em)
  RETURNING id INTO v_id;
  IF p_retomar_em IS NOT NULL THEN
    UPDATE sncf_tarefas t SET status='aguardando_terceiro', updated_at=now() FROM processo_tarefa l
     WHERE l.tarefa_id=t.id AND l.fechada_em IS NULL AND l.caso_tipo='garantia' AND l.caso_id=g.id AND t.status IN ('pendente','em_andamento');
  END IF;
  RETURN v_id;
END $f$;
REVOKE ALL ON FUNCTION public.garantia_registrar_andamento(uuid,text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.garantia_registrar_andamento(uuid,text,date) TO authenticated, service_role;

DO $do$
DECLARE d text; a text;
BEGIN
  d := pg_get_viewdef('public.vw_garantia_caso'::regclass);
  a := 'AS passo_atual';
  IF position(a IN d)=0 THEN RAISE EXCEPTION 'âncora passo_atual sumiu'; END IF;
  d := replace(d, a, a || $c$,
    COALESCE(pc.nome_fantasia, pc.razao_social, o.cliente_nome_snapshot) AS cliente_nome,
    ( SELECT string_agg(DISTINCT t.area_nome, ' · ') FROM vw_processo_tarefa t WHERE t.caso_tipo='garantia' AND t.caso_id=g.id AND t.aberta) AS passo_area,
    ( SELECT min(t.prazo_data) FROM vw_processo_tarefa t WHERE t.caso_tipo='garantia' AND t.caso_id=g.id AND t.aberta) AS passo_prazo,
    COALESCE(( SELECT bool_or(t.atrasada) FROM vw_processo_tarefa t WHERE t.caso_tipo='garantia' AND t.caso_id=g.id AND t.aberta), false) AS passo_atrasado,
    CASE WHEN g.status='aberto' AND g.variacao='nao_recebeu' AND g.reposicao_entregue_em IS NOT NULL
      THEN (g.reposicao_entregue_em::date + ( SELECT pr.valor::int FROM processo_regra pr WHERE pr.codigo='GAR-PRZ-VIGIA' AND pr.ativo LIMIT 1)) - current_date END AS vigia_dias_restantes,
    ( SELECT sum(co.custo_total) FROM concessao_ocorrencia co WHERE co.pedido_id=g.pedido_reposicao_id) AS custo_concessao$c$);
  a := 'LEFT JOIN devolucao d ON ((d.id = g.devolucao_id))';
  IF position(a IN d)=0 THEN RAISE EXCEPTION 'âncora join devolucao sumiu'; END IF;
  d := replace(d, a, a || ' LEFT JOIN parceiros_comerciais pc ON pc.id = o.parceiro_id');
  EXECUTE 'CREATE OR REPLACE VIEW public.vw_garantia_caso WITH (security_invoker=true) AS ' || d;
END $do$;