SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_xpm_fatura_conferir(p_fatura_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare f record; v_exp_sncf numeric; v_exp_det numeric; v_rec_sncf numeric; v_rec_det numeric; v_rec_vol numeric; v_por_volume boolean; v_n int := 0;
begin
  select * into f from xpm_fatura where id=p_fatura_id; if f.id is null then raise exception 'fatura não encontrada'; end if;
  select sum(coalesce(i.quantidade_atendida,i.quantidade_solicitada)) into v_exp_sncf from xpm_expedicao e join xpm_expedicao_item i on i.expedicao_codigo=e.codigo
    where e.suprimida_em is null and e.data_expedicao >= f.competencia and e.data_expedicao < f.competencia + interval '1 month';
  select sum(qtde) into v_exp_det from xpm_fatura_detalhe where fatura_id=f.id and aba='exp';
  select sum(qtd_recebida) into v_rec_sncf from xpm_termo_linha where data_termo >= f.competencia and data_termo < f.competencia + interval '1 month';
  select sum(qtde) into v_rec_det from xpm_fatura_detalhe where fatura_id=f.id and aba='rec';
  -- volumes do mês: campo Volumes das NFs de importação com termo no mês + volumes da aba Descarga (NFs sem importação)
  select coalesce((select sum(n.volumes) from importacao_nf n where n.volumes is not null and exists (select 1 from xpm_termo_linha t where t.nf_numero=n.numero and t.data_termo >= f.competencia and t.data_termo < f.competencia + interval '1 month')),0)
       + coalesce((select sum((d.dados->>'Volumes')::numeric) from xpm_fatura_detalhe d where d.fatura_id=f.id and d.aba='desc' and (d.dados->>'Volumes') ~ '^[0-9.]+$' and not exists (select 1 from importacao_nf n where n.numero::text = d.nf and n.volumes is not null)),0)
    into v_rec_vol;
  -- recebimento por volume = quantidade cobrada muito menor que as unidades do detalhe (regra: < 20% das unidades)
  select coalesce(l.qtde_cobrada,0) > 0 and coalesce(v_rec_det,0) > 0 and l.qtde_cobrada < 0.2*v_rec_det into v_por_volume from xpm_fatura_linha l where l.fatura_id=f.id and l.servico_chave='receb_unid';
  update xpm_fatura_linha l set qtde_medida = v_exp_sncf, fonte_medida = 'xpm_expedicao_item (expedido no mês)',
    divergencia_qtde = coalesce(l.qtde_cobrada,0) - coalesce(v_exp_sncf,0), divergencia_valor = (coalesce(l.qtde_cobrada,0) - coalesce(v_exp_sncf,0)) * coalesce(l.preco_cobrado,0),
    status = case when v_exp_sncf is null then 'sem_medida' when abs(coalesce(l.qtde_cobrada,0) - v_exp_sncf) <= greatest(1, 0.01*coalesce(l.qtde_cobrada,0)) then 'ok' else 'divergente' end
  where l.fatura_id=f.id and l.servico_chave in ('exp_f1','exp_f2','exp_f3') and coalesce(l.qtde_cobrada,0) > 0 and l.status in ('pendente','ok','divergente','sem_medida');
  get diagnostics v_n = row_count;
  if v_rec_det is null then
    update xpm_fatura_linha set qtde_medida = null, divergencia_qtde = null, divergencia_valor = null, status = 'sem_medida', fonte_medida = 'aba Recebimento ausente na planilha da XPM'
    where fatura_id = f.id and servico_chave = 'receb_unid' and coalesce(qtde_cobrada,0) > 0 and status in ('pendente','ok','divergente','sem_medida');
  elsif coalesce(v_por_volume,false) then
    update xpm_fatura_linha l set qtde_medida = v_rec_vol, fonte_medida = 'volumes (NF de importação + aba Descarga)',
      divergencia_qtde = coalesce(l.qtde_cobrada,0) - coalesce(v_rec_vol,0), divergencia_valor = (coalesce(l.qtde_cobrada,0) - coalesce(v_rec_vol,0)) * coalesce(l.preco_cobrado,0),
      status = case when v_rec_vol is null or v_rec_vol = 0 then 'sem_medida' when abs(coalesce(l.qtde_cobrada,0) - v_rec_vol) <= greatest(1, 0.02*coalesce(l.qtde_cobrada,0)) then 'ok' else 'divergente' end
    where l.fatura_id=f.id and l.servico_chave in ('receb_unid','desc_vol') and coalesce(l.qtde_cobrada,0) > 0 and l.status in ('pendente','ok','divergente','sem_medida');
  else
    update xpm_fatura_linha l set qtde_medida = v_rec_sncf, fonte_medida = 'xpm_termo_linha (termos do mês)',
      divergencia_qtde = coalesce(l.qtde_cobrada,0) - coalesce(v_rec_sncf,0), divergencia_valor = (coalesce(l.qtde_cobrada,0) - coalesce(v_rec_sncf,0)) * coalesce(l.preco_cobrado,0),
      status = case when v_rec_sncf is null then 'sem_medida' when abs(coalesce(l.qtde_cobrada,0) - v_rec_sncf) <= greatest(1, 0.02*coalesce(l.qtde_cobrada,0)) then 'ok' else 'divergente' end
    where l.fatura_id=f.id and l.servico_chave='receb_unid' and coalesce(l.qtde_cobrada,0) > 0 and l.status in ('pendente','ok','divergente','sem_medida');
  end if;
  update xpm_fatura_linha l set status='ok', fonte_medida='regra contratual' where l.fatura_id=f.id and l.status='pendente' and l.servico_chave in ('end_virtual','minimo_fixo','desconto');
  update xpm_fatura_linha l set status='sem_medida', fonte_medida='aprovação humana (HE/urgência/adequação/containers)' where l.fatura_id=f.id and l.status='pendente' and coalesce(l.valor_cobrado,0)<>0 and l.servico_chave in ('he_util','he_fds','ped_emerg','adeq_extra','adeq_etiq','adeq_full','adeq_kit','receb_cont20','receb_cont40','cont20_extra','desc_pallet','desc_vol','pos_extra');
  update xpm_fatura_linha l set status='sem_medida', fonte_medida='pendente F2b (cubagem/estoque/caixas)' where l.fatura_id=f.id and l.status='pendente' and coalesce(l.valor_cobrado,0)<>0 and (l.servico_chave like 'arm_%' or l.servico_chave in ('seguro','insumos'));
  update xpm_fatura_linha l set status='ok', fonte_medida='valor zero' where l.fatura_id=f.id and l.status='pendente' and coalesce(l.valor_cobrado,0)=0;
  update xpm_fatura set status='conferida', updated_at=now() where id=f.id and status='recebida';
  return jsonb_build_object('fatura_id',f.id,'competencia',f.competencia,'por_volume',v_por_volume,'exp_cobrado_detalhe',v_exp_det,'exp_medido_sncf',v_exp_sncf,'rec_cobrado_detalhe',v_rec_det,'rec_medido_sncf',v_rec_sncf,'rec_volumes',v_rec_vol,
    'linhas_divergentes',(select count(*) from xpm_fatura_linha where fatura_id=f.id and status='divergente'),
    'pedidos_so_na_fatura',(select count(*) from vw_xpm_fatura_expedicao_conf c where c.fatura_id=f.id and situacao='so_na_fatura'),
    'pedidos_so_no_sncf',(select count(*) from vw_xpm_fatura_expedicao_conf c where c.fatura_id=f.id and situacao='so_no_sncf'),
    'pedidos_qtde_diferente',(select count(*) from vw_xpm_fatura_expedicao_conf c where c.fatura_id=f.id and situacao='quantidade'));
end $function$