SET LOCAL lock_timeout = '3s';
ALTER TABLE public.produto_agrupamento ADD COLUMN IF NOT EXISTS encerrado_motivo text;

CREATE OR REPLACE VIEW public.vw_produto_agrupamento_lista AS
 SELECT id, sistema, colecao, titulo, chave, status, id_externo, vigente_de, vigente_ate,
    COALESCE((SELECT array_agg(e.campo ORDER BY e.posicao) FROM produto_agrupamento_eixo e WHERE e.agrupamento_id = a.id), '{}'::text[]) AS eixos,
    (SELECT count(*) FROM produto_agrupamento_sku k WHERE k.agrupamento_id = a.id) AS skus,
    a.encerrado_por,
    a.encerrado_motivo,
    (SELECT p.full_name FROM profiles p WHERE p.user_id = a.encerrado_por LIMIT 1) AS encerrado_por_nome
   FROM produto_agrupamento a;

CREATE OR REPLACE FUNCTION public.fn_agrupamento_encerrar_desfeito(p_id uuid, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_status text; v_motivo text;
begin
  select status, encerrado_motivo into v_status, v_motivo from produto_agrupamento where id = p_id for update;
  if not found then raise exception 'Agrupamento % não encontrado', p_id; end if;
  if v_status = 'encerrado' and v_motivo = 'desfeito' then return jsonb_build_object('ja_encerrado', true); end if;
  if v_status <> 'publicado' then raise exception 'Agrupamento % está "%"; só publicado pode ser desfeito', p_id, v_status; end if;
  update produto_agrupamento_sku set vigente = false where agrupamento_id = p_id;
  update produto_agrupamento set status = 'encerrado', vigente_ate = now(), encerrado_por = p_user, encerrado_motivo = 'desfeito' where id = p_id;
  return jsonb_build_object('ja_encerrado', false);
end $$;
REVOKE ALL ON FUNCTION public.fn_agrupamento_encerrar_desfeito(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agrupamento_encerrar_desfeito(uuid, uuid) TO service_role;