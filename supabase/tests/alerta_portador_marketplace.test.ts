import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

Deno.test('alerta de portador respeita a dimensão e preserva os demais alertas', async (t) => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE marketplace_modo_modal(modo text PRIMARY KEY, modal_codigo text);
      CREATE TABLE marketplace_loja(codigo text PRIMARY KEY, modo_entrega text);
      INSERT INTO marketplace_modo_modal VALUES
        ('tiktok_envios','TRANSPORTADORA'),('mercado_envios','MERCADO_ENVIOS'),
        ('shopee_envios','SHOPEE_ENVIOS'),('transportadora_propria','TRANSPORTADORA');
      INSERT INTO marketplace_loja VALUES ('TIK','tiktok_envios'),('ML','mercado_envios'),('SPE','shopee_envios');
      CREATE TABLE pedidos_teste(id_externo text, marketplace_codigo text, estagio text, custo_transporte numeric, alerta_evento text);
      INSERT INTO pedidos_teste SELECT 'TIK-000' || n, 'TIK','em_transporte',NULL,NULL FROM generate_series(3,8) n;
      CREATE VIEW vw_gestao_b2c AS SELECT 1 AS id;
      CREATE VIEW vw_venda_direta_gestao AS SELECT 1 AS id;
      CREATE VIEW vw_gestao_marketplace WITH (security_invoker=true) AS
      SELECT e.*, CASE
        WHEN (e.estagio = ANY (ARRAY['cancelado'::text, 'entregue'::text])) THEN NULL::text
        WHEN ((e.marketplace_codigo = 'TIK'::text) AND (e.estagio = 'em_transporte'::text) AND (e.custo_transporte IS NULL)) THEN 'Despachado sem portador registrado — registre quem levou e o valor'::text
        ELSE e.alerta_evento END AS alerta FROM pedidos_teste e CROSS JOIN (SELECT 1 AS marcador) outra_fonte;
    `);
    await db.exec(await Deno.readTextFile(new URL('../../drizzle/migrations/0273_alerta_portador_marketplace.sql', import.meta.url)));
    const alerta = async (id: string) => (await db.query<{ alerta: string | null }>('SELECT alerta FROM vw_gestao_marketplace WHERE id_externo=$1', [id])).rows[0].alerta;
    await t.step('os seis TikTok ficam sem alerta', async () => {
      assertEquals((await db.query('SELECT id_externo FROM vw_gestao_marketplace WHERE alerta IS NOT NULL')).rows, []);
      assertEquals((await db.query('SELECT id_externo FROM vw_gestao_marketplace')).rows.length, 6);
    });
    await t.step('ML e Shopee de plataforma também dispensam portador', async () => {
      await db.exec(`INSERT INTO pedidos_teste VALUES ('ML-TESTE','ML','em_transporte',NULL,NULL),('SPE-TESTE','SPE','em_transporte',NULL,NULL);`);
      assertEquals(await alerta('ML-TESTE'), null);
      assertEquals(await alerta('SPE-TESTE'), null);
    });
    await t.step('a mesma Shopee com modalidade própria volta a alertar', async () => {
      await db.exec(`UPDATE marketplace_loja SET modo_entrega='transportadora_propria' WHERE codigo='SPE';`);
      assertEquals(await alerta('SPE-TESTE'), 'Despachado sem portador registrado — registre quem levou e o valor');
    });
    await t.step('loja nova de plataforma funciona sem código fixo', async () => {
      await db.exec(`INSERT INTO marketplace_loja VALUES ('NOVA','mercado_envios'); INSERT INTO pedidos_teste VALUES ('NOVA-TESTE','NOVA','em_transporte',NULL,NULL);`);
      assertEquals(await alerta('NOVA-TESTE'), null);
    });
    await t.step('modalidade desconhecida não oculta pendência; custo zero registrado basta', async () => {
      await db.exec(`UPDATE marketplace_loja SET modo_entrega='modal_nao_cadastrado' WHERE codigo='SPE';`);
      assertEquals(await alerta('SPE-TESTE'), 'Despachado sem portador registrado — registre quem levou e o valor');
      await db.exec(`UPDATE pedidos_teste SET custo_transporte=0 WHERE id_externo='SPE-TESTE';`);
      assertEquals(await alerta('SPE-TESTE'), null);
    });
    await t.step('dispensar portador não remove outro alerta; finais continuam sem alerta', async () => {
      await db.exec(`UPDATE pedidos_teste SET alerta_evento='Erro de automação' WHERE id_externo='TIK-0003';`);
      assertEquals(await alerta('TIK-0003'), 'Erro de automação');
      await db.exec(`UPDATE pedidos_teste SET estagio='entregue' WHERE id_externo='TIK-0003';`);
      assertEquals(await alerta('TIK-0003'), null);
    });
  } finally { await db.close(); }
});
