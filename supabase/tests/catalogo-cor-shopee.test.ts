// Executes the actual migration and local application RPC in isolated PostgreSQL.
import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals, assertRejects, assert } from 'jsr:@std/assert@1';
const ler = (p: string) => Deno.readTextFile(new URL(p,import.meta.url));
const ator = '00000000-0000-0000-0000-000000000001';
const leitura = '00000000-0000-0000-0000-000000000002';
const id = '00000000-0000-0000-0000-000000000003';

Deno.test('cor Shopee: campo só SNCF, gravação, null auditado, limite e portão do serviço',async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid);
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.role',true),'service_role') $$;
      CREATE TABLE sncf_produtos(cod_cadastro text PRIMARY KEY,descricao_tecnica text);
      CREATE TABLE produto_ficha_nascimento(campo text PRIMARY KEY,bloco text,rotulo text,descricao text,dono text,onde_resolver text,porta_escrita text,importavel_planilha boolean,obrigatorio boolean,conta_como_furo boolean,contexto_planilha boolean,ordem int,regra_formato text,regra_parametro jsonb);
      CREATE TABLE produto_campo_destino(campo text,ativo boolean);
      CREATE TABLE catalogo_planilha_leitura(id uuid PRIMARY KEY,ambiente text,status text,lida_em timestamptz DEFAULT now());
      CREATE TABLE catalogo_planilha_mudanca(id uuid PRIMARY KEY,leitura_id uuid,cod_cadastro text,campo text,dono text,tipo text,status text,valor_planilha jsonb,escolha text,erro text,resolvido_por uuid,resolvido_em timestamptz);
      CREATE TABLE catalogo_planilha_base(cod_cadastro text,campo text,valor jsonb,leitura_id uuid,atualizado_em timestamptz DEFAULT now(),UNIQUE(cod_cadastro,campo));
      CREATE TABLE audit_log(user_id uuid,acao text,tabela text,registro_id text,dados_antes jsonb,dados_depois jsonb,justificativa text);
      CREATE FUNCTION fn_upsert_catalogo(jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
      INSERT INTO auth.users VALUES('${ator}');
      INSERT INTO sncf_produtos VALUES('01234','Texto preservado');
      INSERT INTO catalogo_planilha_leitura(id,ambiente,status) VALUES('${leitura}','oficial','comparada');
      INSERT INTO produto_ficha_nascimento(campo,porta_escrita,importavel_planilha) VALUES('descricao_tecnica','sncf',true);
    `);
    const anterior = await ler('../../drizzle/migrations/0143_catalogo_v2_agrupamento_descricao_tecnica.sql');
    await db.exec(anterior.slice(anterior.indexOf('CREATE OR REPLACE FUNCTION public.fn_catalogo_aplicar_locais')));
    await db.exec('BEGIN;'+await ler('../../drizzle/migrations/0214_catalogo_v2_cor_shopee.sql')+'COMMIT;');
    assertEquals((await db.query('SELECT porta_escrita,importavel_planilha,regra_parametro FROM produto_ficha_nascimento WHERE campo=\'cor_shopee\'')).rows,[{porta_escrita:'sncf',importavel_planilha:true,regra_parametro:{n:30}}]);
    async function aplicar(campo: string,valor: string|null) {
      await db.query(`DELETE FROM catalogo_planilha_mudanca WHERE id=$1`,[id]);
      await db.query(`INSERT INTO catalogo_planilha_mudanca(id,leitura_id,cod_cadastro,campo,dono,tipo,status,valor_planilha) VALUES($1,$2,'01234',$3,'produto','mudanca','pendente',$4)`,[id,leitura,campo,JSON.stringify(valor)]);
      return (await db.query<{r:{ok:boolean;feitas:number;resultados:{erro?:string}[]}}>('SELECT fn_catalogo_aplicar_locais(ARRAY[$1::uuid],$2::uuid) r',[id,ator])).rows[0].r;
    }
    assertEquals((await aplicar('cor_shopee','Texture Metallic Gradient')).feitas,1);
    assertEquals((await db.query('SELECT cor_shopee FROM sncf_produtos')).rows,[{cor_shopee:'Texture Metallic Gradient'}]);
    assertEquals((await aplicar('cor_shopee',null)).feitas,1);
    assertEquals((await db.query('SELECT cor_shopee,descricao_tecnica FROM sncf_produtos')).rows,[{cor_shopee:null,descricao_tecnica:'Texto preservado'}]);
    assertEquals((await db.query('SELECT valor FROM catalogo_planilha_base WHERE campo=\'cor_shopee\'')).rows,[{valor:null}]);
    assertEquals((await db.query('SELECT dados_depois FROM audit_log WHERE dados_depois=\'{"cor_shopee":null}\'::jsonb')).rows,[{dados_depois:{cor_shopee:null}}]);
    const longa = await aplicar('cor_shopee','x'.repeat(31));
    assertEquals(longa.feitas,0);
    assert(longa.resultados[0].erro?.includes('sncf_produtos_cor_shopee_30'));
    assertEquals((await aplicar('descricao_tecnica',null)).resultados[0].erro,'Valor vazio não é aplicado.');
    await db.exec("SET test.role='authenticated'");
    await assertRejects(()=>aplicar('cor_shopee','Rosa'),Error,'Somente serviço.');
  } finally { await db.close(); }
});