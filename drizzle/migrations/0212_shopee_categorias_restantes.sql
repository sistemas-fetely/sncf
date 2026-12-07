SET LOCAL lock_timeout = '3s';
INSERT INTO public.shopee_categoria_map (grupo, categoria_id, categoria_path, ativo, definido_por)
SELECT v.grupo, v.categoria_id, v.categoria_path, true, 'Flávio 06/12/2026'
FROM (VALUES
 ('Chapéu', 101268, 'Casa e Decoração/Artigos de Festa/Chapéus e Máscaras de Festa'),
 ('Tags', 101266, 'Casa e Decoração/Artigos de Festa/Cartões'),
 ('Place card', 101266, 'Casa e Decoração/Artigos de Festa/Cartões'),
 ('Varal', 101269, 'Casa e Decoração/Artigos de Festa/Faixas'),
 ('Sacola', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Forminha', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Display', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Porta Guardanapo', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Confete', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Topper', 101270, 'Casa e Decoração/Artigos de Festa/Outros'),
 ('Topper de Cupcake', 101270, 'Casa e Decoração/Artigos de Festa/Outros')
) AS v(grupo, categoria_id, categoria_path)
WHERE NOT EXISTS (
 SELECT 1 FROM public.shopee_categoria_map c
 WHERE lower(trim(c.grupo)) = lower(trim(v.grupo))
)
ON CONFLICT (grupo) DO NOTHING;