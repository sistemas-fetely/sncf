SET LOCAL lock_timeout = '3s';

INSERT INTO public.processo_regra (codigo, processo_id, nome, valor, unidade, conta_a_partir_de, definido_por, definido_em, motivo)
VALUES ('DEV-PRZ-SEM-POSTAGEM', '153e3794-b065-48fc-9623-a17c71aab27e', 'Prazo máximo para o cliente postar a reversa', 30, 'dias_corridos', 'devolução aberta', 'Flávio Simeliovich', '2026-12-01', 'Passado o prazo sem postagem, a devolução pode ser cancelada (cliente não postou). Cancelamento é manual.');

INSERT INTO public.processo_passo (processo_id, ordem, nome, codigo, area_id, trecho, canal, fato_inicio, fato_fim, regra_prazo_codigo, fecha_por, o_que_falta, quem_executa)
SELECT s.processo_id, s.ordem + 5, 'Cliente não postou no prazo — confirmar com o cliente e cancelar a devolução', 'encerrar_sem_postagem', s.area_id, s.trecho, s.canal,
  'reversa.prazo_vencido', 'devolucao.cancelada_ou_reversa.postada_ou_recebida', 'DEV-PRZ-CONTATO-CLIENTE', 'sistema', 'Fecha sozinha quando a devolução for cancelada ou o cliente postar.', s.quem_executa
FROM public.processo_passo s
WHERE s.processo_id = '153e3794-b065-48fc-9623-a17c71aab27e' AND s.codigo = 'acompanhar_postagem' AND s.ativo AND s.canal IN ('b2c','b2b','site_sp');

-- Adds the reversa.prazo_vencido fact to the process engine (fn_processo_devolucao_devidas) by patching the live definition:
-- acompanhar_postagem stops being due once the deadline passes, and encerrar_sem_postagem becomes due instead.
DO $mig$
DECLARE v_def text := pg_get_functiondef('public.fn_processo_devolucao_devidas()'::regprocedure);
  v_old text := $o$  from dev where rastreio_reverso is not null and rastreio_status is null and not coalesce(e3_recebida,false)
union all$o$;
  v_new text := $n$  from dev where rastreio_reverso is not null and rastreio_status is null and not coalesce(e3_recebida,false)
    and not (coalesce(dias_desde,0) >= coalesce((select g.valor from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo), 2147483647))
union all
-- reversa.prazo_vencido: reversa registrada, sem postagem (rastreio_status nulo), não recebida e aberta há >= DEV-PRZ-SEM-POSTAGEM dias.
-- Fecha quando a devolução é cancelada (sai de dev), o cliente posta (rastreio_status) ou ela é recebida.
select 'encerrar_sem_postagem',canal,'devolucao',id,numero,'Cliente não postou no prazo — confirmar e cancelar · '||numero||' · '||coalesce(cliente,''),
  numero||' · pedido '||coalesce(pedido_ref,'')||' · '||coalesce(cliente,'')||E'.\nEtiqueta reversa '||rastreio_reverso||' sem postagem há '||coalesce(dias_desde,0)||' dias (prazo: '||(select g.valor::int from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo)||E' dias, regra DEV-PRZ-SEM-POSTAGEM).\nO que fazer: confirmar com o cliente; se ele não vai devolver, cancelar a devolução. Fecha sozinha quando a devolução for cancelada ou o cliente postar.\nBancada: Devoluções.', current_date
  from dev where rastreio_reverso is not null and rastreio_status is null and not coalesce(e3_recebida,false)
    and coalesce(dias_desde,0) >= (select g.valor from processo_regra g where g.codigo='DEV-PRZ-SEM-POSTAGEM' and g.ativo)
union all$n$;
BEGIN
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'fn_processo_devolucao_devidas mudou: trecho de acompanhar_postagem não encontrado'; END IF;
  EXECUTE replace(v_def, v_old, v_new);
END $mig$;