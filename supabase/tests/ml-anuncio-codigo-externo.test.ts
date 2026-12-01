import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals } from 'jsr:@std/assert@1';

const ler = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
async function preparar() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE sncf_produtos (sku text, codigo_externo text, cod_cadastro text, ativo boolean, nome_comercial text, preco_varejo numeric, atualizado_em timestamptz, fase_sncf text);
    CREATE TABLE produto_fase_sncf_dim (slug text, ml_anuncio text);
    CREATE TABLE produto_kit (sku text, ativo boolean);
    CREATE TABLE bling_anuncio (sku text, sumiu_em timestamptz, anuncio_loja_id text, criado_em timestamptz);
    CREATE TABLE ml_anuncio_planilha (sku text);
    CREATE TABLE ml_ficha_planilha (sku text);
    CREATE TABLE ml_anuncio_novo_geracao (id uuid, itens jsonb, gerado_em timestamptz, anunciado_em timestamptz);
    CREATE VIEW vw_ml_ficha_produto AS SELECT sku,cod_cadastro,'Velas'::text categoria_path,'{}'::jsonb valores FROM sncf_produtos;
    INSERT INTO produto_fase_sncf_dim VALUES ('operacional','ativo');
    INSERT INTO sncf_produtos VALUES ('SKU-COMPLETO','01588','01588',true,'Vela',10,now(),'operacional'), ('LEGADO','LEGADO','01001',true,'Vela antiga',10,now(),'operacional');
  `);
  const elig = await ler('../../drizzle/migrations/0134_ml_anuncio_fase_atributos.sql');
  const conferir = await ler('../../drizzle/migrations/0128_ml_anuncio_novo_geracao.sql');
  await db.exec(elig.slice(elig.indexOf('CREATE OR REPLACE FUNCTION public.fn_ml_produtos_elegiveis'), elig.indexOf('$f$;') + 4));
  await db.exec(conferir.slice(conferir.indexOf('CREATE OR REPLACE FUNCTION public.fn_ml_anuncio_novo_conferir'), conferir.indexOf('END $$;') + 7));
  await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0150_ml_anuncio_codigo_externo.sql') + 'COMMIT;');
  return db;
}
for (const tabela of ['bling_anuncio', 'ml_anuncio_planilha', 'ml_ficha_planilha']) {
  for (const codigo of ['SKU-COMPLETO', '01588']) {
    Deno.test(`elegibilidade: ${tabela} aceita ${codigo} e reset preserva todos`, async () => {
      const db = await preparar();
      try {
        await db.exec(`INSERT INTO ${tabela}(sku) VALUES ('${codigo}')`);
        assertEquals((await db.query('SELECT sku FROM fn_ml_produtos_elegiveis(false)')).rows, [{ sku: 'LEGADO' }]);
        assertEquals((await db.query('SELECT count(*)::int n FROM fn_ml_produtos_elegiveis(true)')).rows, [{ n: 2 }]);
      } finally { await db.close(); }
    });
  }
}
for (const [trilha, espelho] of [['SKU-COMPLETO', '01588'], ['01588', 'SKU-COMPLETO'], ['LEGADO', 'LEGADO']]) {
  Deno.test(`conferência da geração: trilha ${trilha} casa espelho ${espelho}`, async () => {
    const db = await preparar();
    try {
      await db.exec(`INSERT INTO ml_anuncio_novo_geracao VALUES ('00000000-0000-0000-0000-000000000001','[{"sku":"${trilha}"}]',now(),NULL);
        INSERT INTO bling_anuncio VALUES ('${espelho}',NULL,'MLB123',now()), ('OUTRO',NULL,'MLB999',now());
        SELECT fn_ml_anuncio_novo_conferir();`);
      assertEquals((await db.query('SELECT itens->0->\'mlbs\' mlbs, anunciado_em IS NOT NULL anunciado FROM ml_anuncio_novo_geracao')).rows, [{ mlbs: ['MLB123'], anunciado: true }]);
    } finally { await db.close(); }
  });
}