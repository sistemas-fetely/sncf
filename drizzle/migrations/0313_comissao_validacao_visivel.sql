SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.vw_fila_comissao_validacao WITH (security_invoker = true) AS
SELECT a.id AS apuracao_id, a.pedido_id, a.vendedor_id, a.competencia,
       a.valor_devido, a.status, a.criado_em::date AS desde
FROM public.comissao_apuracao a
WHERE a.status = 'aguardando_validacao';
GRANT SELECT ON public.vw_fila_comissao_validacao TO authenticated, service_role;

INSERT INTO public.tarefas_filas
(chave,nome,descricao,departamento_id,fonte_contagem,fonte_tipo,estado,rota,severidade,ativo,coluna_entrada)
VALUES
('comissao_validacao_comercial','Comissões — validar (comercial)',
 'Comissão nova de representante aguardando aprovação ou ajuste do comercial; só é liberada depois da validação.',
 '7a2db29d-c7ae-4a9d-81b0-48789dea0e84','vw_fila_comissao_validacao','view','pronta',
 '/comercial/comissoes?aba=apurar','alta',true,'desde')
ON CONFLICT (chave) DO UPDATE SET
 nome=EXCLUDED.nome,descricao=EXCLUDED.descricao,departamento_id=EXCLUDED.departamento_id,
 fonte_contagem=EXCLUDED.fonte_contagem,fonte_tipo=EXCLUDED.fonte_tipo,estado=EXCLUDED.estado,
 rota=EXCLUDED.rota,severidade=EXCLUDED.severidade,ativo=EXCLUDED.ativo,coluna_entrada=EXCLUDED.coluna_entrada;

-- Inicializa somente a fila nova; o refresh existente continua atualizando todas a cada dois minutos.
INSERT INTO public.filas_contagem_cache
(chave,nome,rota,severidade,area_nome,total,erro,ordem,atualizado_em)
SELECT f.chave,f.nome,f.rota,f.severidade,d.nome,
       (SELECT count(*) FROM public.vw_fila_comissao_validacao),NULL::text,f.ordem,clock_timestamp()
FROM public.tarefas_filas f LEFT JOIN public.departamentos d ON d.id=f.departamento_id
WHERE f.chave='comissao_validacao_comercial'
ON CONFLICT (chave) DO UPDATE SET
 nome=EXCLUDED.nome,rota=EXCLUDED.rota,severidade=EXCLUDED.severidade,area_nome=EXCLUDED.area_nome,
 total=EXCLUDED.total,erro=EXCLUDED.erro,ordem=EXCLUDED.ordem,atualizado_em=EXCLUDED.atualizado_em;