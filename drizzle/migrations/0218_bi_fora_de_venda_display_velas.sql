SET LOCAL lock_timeout = '3s';
INSERT INTO public.ic_categoria_dim(codigo, rotulo, ordem, ativo) VALUES ('fora_de_venda','Fora de venda (PDV/bonificação)',99,false)
ON CONFLICT (codigo) DO UPDATE SET rotulo=EXCLUDED.rotulo, ordem=EXCLUDED.ordem, ativo=EXCLUDED.ativo;
INSERT INTO public.ic_colecao_categoria(colecao, categoria) VALUES ('Display Velas','fora_de_venda')
ON CONFLICT (colecao) DO UPDATE SET categoria=EXCLUDED.categoria, atualizado_em=now();
CREATE OR REPLACE VIEW public.ic_vw_sku AS
 SELECT p.sku,
    d.codigo AS categoria_codigo,
    d.rotulo AS categoria,
    d.ordem AS categoria_ordem,
    p.colecao,
    p.grupo,
        CASE
            WHEN (cc.colecao IS NOT NULL) THEN concat_ws(' · '::text, p.grupo, NULLIF(p.tipo, p.grupo), p.cor_nome)
            ELSE
            CASE p.grupo
                WHEN 'Vela'::text THEN concat_ws(' · '::text, p.tamanho_numero, p.cor_nome)
                WHEN 'Copos e Taças'::text THEN concat_ws(' · '::text, p.tipo, p.cor_nome)
                WHEN 'Jogo Americano'::text THEN concat_ws(' · '::text, p.tipo, p.cor_nome)
                WHEN 'Talheres'::text THEN concat_ws(' · '::text, p.tipo, p.cor_nome)
                ELSE concat_ws(' · '::text, p.grupo, NULLIF(p.tipo, p.grupo), p.cor_nome)
            END
        END AS variante,
    p.nome_operacional AS nome,
    p.numero_vela AS numero,
    p.preco_custo
   FROM ((sncf_produtos p
     LEFT JOIN ic_colecao_categoria cc ON ((cc.colecao = p.colecao)))
     JOIN ic_categoria_dim d ON ((d.codigo = COALESCE(cc.categoria,
        CASE p.grupo
            WHEN 'Vela'::text THEN 'velas'::text
            WHEN 'Copos e Taças'::text THEN 'copos_tacas'::text
            WHEN 'Talheres'::text THEN 'talheres'::text
            WHEN 'Jogo Americano'::text THEN 'jogos_americanos'::text
            ELSE 'mesa_posta'::text
        END))))
  WHERE d.ativo;