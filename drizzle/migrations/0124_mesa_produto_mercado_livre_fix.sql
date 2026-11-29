SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.fn_mesa_produto(p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_busca text := unaccent(lower(coalesce(p->>'busca','')));
  v_sit text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'situacao','[]')) x), '{}');
  v_fase text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'fase','[]')) x), '{}');
  v_col text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'colecao','[]')) x), '{}');
  v_grp text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'grupo','[]')) x), '{}');
  v_sis text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p->'sistemas','[]')) x), '{}');
  v_ind text := nullif(p->>'indicador','');
  v_ordem text := coalesce(p->>'ordem_coluna','cod_cadastro');
  v_dir text := case when lower(coalesce(p->>'ordem_dir','asc'))='desc' then 'desc' else 'asc' end;
  v_pagina int := greatest(1, coalesce((p->>'pagina')::int,1));
  v_tam int := least(500, greatest(1, coalesce((p->>'tamanho')::int,50)));
  v_total bigint; v_linhas jsonb; v_facetas jsonb; v_cards jsonb;
begin
  if v_ordem not in ('cod_cadastro','sku','nome_comercial','fase_ordem','pendencias','qtd_falta_proxima','qtd_divergencias','atualizado_em') then v_ordem := 'cod_cadastro'; end if;

  drop table if exists _mesa_base; drop table if exists _mesa_pred;
  create temp table _mesa_base on commit drop as
  select * from vw_produto_mesa_v2 m where (v_busca = '' or m.busca_texto like '%'||v_busca||'%');

  -- Mercado Livre (29/11/2026): agregado do espelho bling_anuncio (sumiu_em is null),
  -- ligado por sku e, quando o anúncio não tem sku, por cod_cadastro. Principal = publicado
  -- primeiro (situação 1), depois maior id. Cor/rótulo vêm de bling_anuncio_situacao_dim.
  drop table if exists _mesa_ml;
  create temp table _mesa_ml on commit drop as
  with lig as (
    select m.sku, a.id, a.situacao from _mesa_base m join bling_anuncio a on a.sku = m.sku and a.sumiu_em is null
    union all
    select m.sku, a.id, a.situacao from _mesa_base m join bling_anuncio a
      on a.sku is null and a.cod_cadastro is not null and a.cod_cadastro = m.cod_cadastro and a.sumiu_em is null
  ), ag as (
    select l.sku, count(*)::int qtd,
      count(*) filter (where l.situacao = 1)::int publicados,
      count(*) filter (where l.situacao in (3,5))::int pausados,
      (array_agg(l.id order by (l.situacao = 1) desc, l.id desc))[1] principal
    from lig l group by l.sku
  )
  select ag.sku, ag.qtd as ml_qtd_anuncios, ag.publicados as ml_qtd_publicados, ag.pausados as ml_qtd_pausados,
    a.anuncio_loja_id as ml_mlb, a.titulo as ml_titulo, a.situacao as ml_situacao,
    d.rotulo as ml_situacao_rotulo, d.cor as ml_situacao_cor, a.preco as ml_preco,
    a.preco_promocional as ml_preco_promocional, a.qtd_imagens as ml_fotos, a.visto_em as ml_visto_em,
    case when a.anuncio_loja_id ~* '^MLB\d+$' then 'https://produto.mercadolivre.com.br/MLB-' || substr(a.anuncio_loja_id, 4) end as ml_url
  from ag join bling_anuncio a on a.id = ag.principal
  left join bling_anuncio_situacao_dim d on d.codigo = a.situacao;

  -- predicado por grupo, reutilizado nas facetas (cada faceta ignora o próprio grupo)
  create temp table _mesa_pred on commit drop as
  select m.sku,
    (cardinality(v_sit)=0 or coalesce(m.situacao,'__sem__') = any(v_sit)) as ok_sit,
    (cardinality(v_fase)=0 or coalesce(m.fase,'__sem__') = any(v_fase)) as ok_fase,
    (cardinality(v_col)=0 or coalesce(m.colecao,'') = any(v_col)) as ok_col,
    (cardinality(v_grp)=0 or coalesce(m.grupo,'') = any(v_grp)) as ok_grp,
    (cardinality(v_sis)=0 or exists (select 1 from unnest(v_sis) s where
        (s='sem_bling' and nullif(btrim(m.cod_bling),'') is null) or
        (s='bling_card_duplicado' and coalesce(m.bling_n_cards,0)>1) or
        (s='sem_shopify' and m.no_shopify is distinct from true) or
        (s='sem_xpm' and nullif(btrim(m.cod_xpm),'') is null) or
        (s='sem_foto_propria' and coalesce(m.foto_origem,'') not in ('propria','produto')) or
        (s='divergencia' and coalesce(m.qtd_divergencias,0)>0) or
        (s='sem_ml' and not exists (select 1 from _mesa_ml x where x.sku=m.sku)))) as ok_sis,
    (v_ind is null or m.fase = v_ind) as ok_ind
  from _mesa_base m;

  select count(*) into v_total from _mesa_pred where ok_sit and ok_fase and ok_col and ok_grp and ok_sis and ok_ind;

  execute format($q$
    select coalesce(jsonb_agg(to_jsonb(m) - 'busca_texto' order by m.%1$I %2$s nulls last, m.cod_cadastro), '[]'::jsonb)
    from (select m.*, ml.ml_qtd_anuncios, ml.ml_qtd_publicados, ml.ml_qtd_pausados, ml.ml_mlb, ml.ml_titulo,
                 ml.ml_situacao, ml.ml_situacao_rotulo, ml.ml_situacao_cor, ml.ml_preco, ml.ml_preco_promocional,
                 ml.ml_fotos, ml.ml_visto_em, ml.ml_url
          from _mesa_base m join _mesa_pred q on q.sku=m.sku left join _mesa_ml ml on ml.sku=m.sku
          where q.ok_sit and q.ok_fase and q.ok_col and q.ok_grp and q.ok_sis and q.ok_ind
          order by m.%1$I %2$s nulls last, m.cod_cadastro
          limit %3$s offset %4$s) m$q$, v_ordem, v_dir, v_tam, (v_pagina-1)*v_tam) into v_linhas;

  select jsonb_build_object(
    'situacao', (select jsonb_agg(jsonb_build_object('valor',d.slug,'rotulo',d.rotulo,'contagem',coalesce(n.n,0)) order by d.ordem)
       from (select slug, rotulo, ordem from produto_mesa_situacao_dim where ativo union all select '__sem__','Sem situação',9999) d
       left join (select coalesce(m.situacao,'__sem__') k, count(*) n from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_fase and q.ok_col and q.ok_grp and q.ok_sis group by 1) n on n.k=d.slug),
    'fase', (select jsonb_agg(jsonb_build_object('valor',d.slug,'rotulo',d.nome,'contagem',coalesce(n.n,0)) order by d.ordem)
       from produto_fase_dim d
       left join (select m.fase k, count(*) n from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_sit and q.ok_col and q.ok_grp and q.ok_sis group by 1) n on n.k=d.slug),
    'colecao', (select jsonb_agg(jsonb_build_object('valor',d.rotulo,'rotulo',d.rotulo,'contagem',coalesce(n.n,0)) order by d.ordem, d.rotulo)
       from produto_colecao_cad_dim d
       left join (select m.colecao k, count(*) n from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_sit and q.ok_fase and q.ok_grp and q.ok_sis group by 1) n on n.k=d.rotulo
       where d.ativo or n.n>0),
    'grupo', (select jsonb_agg(jsonb_build_object('valor',d.rotulo,'rotulo',d.rotulo,'contagem',coalesce(n.n,0)) order by d.rotulo)
       from produto_grupo_dim d
       left join (select m.grupo k, count(*) n from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_sit and q.ok_fase and q.ok_col and q.ok_sis group by 1) n on n.k=d.rotulo
       where coalesce(d.ativo,true) or n.n>0),
    'sistemas', (select jsonb_agg(jsonb_build_object('valor',s.v,'rotulo',s.r,'contagem',
        (select count(*) from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_sit and q.ok_fase and q.ok_col and q.ok_grp and
          case s.v when 'sem_bling' then nullif(btrim(m.cod_bling),'') is null
                   when 'bling_card_duplicado' then coalesce(m.bling_n_cards,0)>1
                   when 'sem_shopify' then m.no_shopify is distinct from true
                   when 'sem_xpm' then nullif(btrim(m.cod_xpm),'') is null
                   when 'sem_foto_propria' then coalesce(m.foto_origem,'') not in ('propria','produto')
                   when 'sem_ml' then not exists (select 1 from _mesa_ml x where x.sku=m.sku)
                   else coalesce(m.qtd_divergencias,0)>0 end)) order by s.o)
       from (values ('sem_bling','Sem Bling',1),('bling_card_duplicado','Card duplicado no Bling',2),('sem_shopify','Sem Shopify',3),('sem_xpm','Sem XPM',4),('divergencia','Com divergência',5),('sem_foto_propria','Sem foto própria',6),('sem_ml','Sem Mercado Livre',7)) s(v,r,o))
  ) into v_facetas;

  select jsonb_agg(jsonb_build_object('id',f.slug,'label',f.nome,'n',coalesce(t.n,0),'linha',
      case when f.slug='ativo' then (case when coalesce(t.pend,0)>0 then t.pend||' com pendência' else 'tudo em ordem' end)
           else nullif((select string_agg(x.n||' '||lower(x.rotulo), ' · ' order by x.ordem)
                        from (select s.rotulo, s.ordem, count(*) n from produto_mesa_situacao_dim s
                              join _mesa_base m on m.fase=f.slug and m.situacao=s.slug join _mesa_pred q on q.sku=m.sku
                              where s.ativo and s.fase_slug=f.slug and q.ok_sit and q.ok_fase and q.ok_col and q.ok_grp and q.ok_sis
                              group by s.rotulo, s.ordem) x), '') end) order by f.ordem)
  into v_cards
  from produto_fase_dim f
  left join (select m.fase, count(*) n, count(*) filter (where m.situacao in ('ativo_sem_bling','ativo_com_furo')) pend
             from _mesa_base m join _mesa_pred q on q.sku=m.sku where q.ok_sit and q.ok_fase and q.ok_col and q.ok_grp and q.ok_sis group by m.fase) t on t.fase=f.slug;

  drop table if exists _mesa_base; drop table if exists _mesa_pred; drop table if exists _mesa_ml;
  return jsonb_build_object('total',v_total,'pagina',v_pagina,'tamanho',v_tam,'linhas',v_linhas,'facetas',v_facetas,'cards',v_cards);
end $function$;