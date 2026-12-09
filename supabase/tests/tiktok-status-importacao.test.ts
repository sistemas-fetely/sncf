import { PGlite } from 'npm:@electric-sql/pglite@0.6.1';
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

const FIXTURE = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth; CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '11111111-1111-1111-1111-111111111111'::uuid $$;
CREATE TABLE pedidos(id uuid PRIMARY KEY,id_externo text,estagio text,canal text,nf_numero text,xpm_expedicao_codigo text,xpm_enviado_em timestamptz,entregue_em timestamptz,entregue_metodo text,area_atual text,proxima_acao text);
CREATE TABLE bling_pedido_fila_mkt(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),marketplace_codigo text,numero_loja text,pedido_id uuid,criado_em timestamptz DEFAULT now());
CREATE TABLE pedido_estagio_canal(canal text,estagio_codigo text,ordem integer);
INSERT INTO pedido_estagio_canal VALUES ('B2C','pre_faturamento',10),('B2C','faturado',20),('B2C','em_transporte',30),('B2C','entregue',40),('B2C','cancelado',99);
CREATE TABLE devolucao(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),numero text,canal text,status text,pedido_id uuid,criado_em timestamptz DEFAULT now());
CREATE TABLE pedido_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pedido_id uuid,tipo_evento text,descricao text,metadata jsonb DEFAULT '{}',automatico boolean DEFAULT true,ator_tipo text,ator_origem text,criado_em timestamptz DEFAULT now());
CREATE TABLE pedido_rastreamento(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pedido_id uuid,codigo_rastreio text UNIQUE,servico text,status_atual text,data_ultima_atualizacao timestamptz,entregue boolean DEFAULT false,eventos jsonb DEFAULT '[]',criado_em timestamptz DEFAULT now(),atualizado_em timestamptz DEFAULT now(),previsao_entrega date,estado_canonico text,entregue_fonte text,entregue_confirmado_em timestamptz);
CREATE VIEW vw_pedido_rastreio_vigente AS SELECT * FROM pedido_rastreamento;
CREATE FUNCTION nivel_do_usuario(uuid) RETURNS integer LANGUAGE sql AS $$ SELECT 4 $$;
CREATE FUNCTION fn_pedido_rastreio_eh_vigente(uuid,text,timestamptz) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION fn_rastreio_estado_canonico(jsonb,text) RETURNS text LANGUAGE sql AS $$ SELECT CASE lower(coalesce($2,'')) WHEN 'em trânsito' THEN 'em_transito' WHEN 'enviado' THEN 'em_transito' ELSE NULL END $$;
CREATE FUNCTION fn_transicionar_pedido(p_pedido_id uuid,p_estagio_destino text,p_acao text,p_motivo text DEFAULT NULL,p_delta jsonb DEFAULT NULL,p_motivo_codigo text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN UPDATE pedidos SET estagio=p_estagio_destino WHERE id=p_pedido_id; INSERT INTO pedido_eventos(pedido_id,tipo_evento,descricao,metadata) VALUES(p_pedido_id,'mudou_estagio',p_motivo,p_delta); RETURN p_pedido_id; END $$;
INSERT INTO pedidos(id,id_externo,estagio,canal) VALUES
 ('00000000-0000-0000-0000-000000000003','TIK-TRANS','faturado','B2C'),
 ('00000000-0000-0000-0000-000000000004','TIK-DEL','em_transporte','B2C'),
 ('00000000-0000-0000-0000-000000000005','TIK-CANC','pre_faturamento','B2C'),
 ('00000000-0000-0000-0000-000000000006','TIK-DEV','entregue','B2C'),
 ('00000000-0000-0000-0000-000000000007','TIK-DEV-ALERTA','em_transporte','B2C'),
 ('00000000-0000-0000-0000-000000000008','TIK-DIV','em_transporte','B2C');
INSERT INTO bling_pedido_fila_mkt(marketplace_codigo,numero_loja,pedido_id) SELECT 'TIK',replace(id_externo,'TIK-',''),id FROM pedidos;
INSERT INTO devolucao(numero,canal,status,pedido_id) VALUES('DEV-MKT-TIK-DEV','marketplace','aguardando_retorno','00000000-0000-0000-0000-000000000006');
INSERT INTO pedido_rastreamento(pedido_id,codigo_rastreio,status_atual) VALUES('00000000-0000-0000-0000-000000000008','OLD-123','Em trânsito');
`;

const base = (order: string, estado: string, sub: string, extra: Record<string, unknown> = {}) => ({
  order_id: order, package_id: `PKG-${order}`, status: estado, substatus: sub, tipo_cancel_devolucao: null,
  skus: [{ seller_sku: 'SKU-A', quantidade: 1, qtd_devolvida: 0 }], valor_pedido: 24.9, valor_reembolsado: 0,
  cancelado_por: null, cancel_motivo: null, criado_em: '2026-12-09T12:00:00-03:00', pago_em: null, rts_em: null,
  enviado_em: null, entregue_em: null, cancelado_em: null, rastreio: `TRACK-${order}`, transportadora: 'J&T', status_nf: null,
  ...extra,
});
const PEDIDOS = [
  base('TRANS', 'Enviado', 'Em trânsito', { skus: [{ seller_sku: 'SKU-A', quantidade: 1, qtd_devolvida: 0 }, { seller_sku: 'SKU-B', quantidade: 2, qtd_devolvida: 0 }], enviado_em: '2026-12-09T14:56:00-03:00' }),
  base('DEL', 'Concluído', 'Entregue', { entregue_em: '2026-11-18T20:29:00-03:00' }),
  base('CANC', 'Cancelado', 'Cancellation completed', { rastreio: null, cancelado_por: 'Comprador', cancel_motivo: 'Não quer mais', cancelado_em: '2026-12-09T15:00:00-03:00' }),
  base('DEV', 'Devolução', 'Refunded', { tipo_cancel_devolucao: 'Return', valor_reembolsado: 24.9 }),
  base('DEV-ALERTA', 'Devolução', 'Refunded', { tipo_cancel_devolucao: 'Refund', valor_reembolsado: 10 }),
  base('DIV', 'Enviado', 'Em trânsito', { rastreio: 'NEW-999' }),
  base('UNKNOWN', 'Enviado', 'Em trânsito'),
];

async function banco() {
  const db = new PGlite();
  await db.exec(FIXTURE);
  const sql = await Deno.readTextFile(Deno.env.get('TIKTOK_MIGRATION') ?? new URL('../../drizzle/migrations/0274_tiktok_importa_status.sql', import.meta.url));
  await db.exec('BEGIN;' + sql + 'COMMIT;');
  await db.exec(`
    CREATE TRIGGER trg_rastreio_derivar_entregue BEFORE INSERT OR UPDATE ON pedido_rastreamento FOR EACH ROW EXECUTE FUNCTION fn_trg_rastreio_derivar_entregue();
    CREATE TRIGGER trg_rastreio_pedido_entregue AFTER INSERT OR UPDATE ON pedido_rastreamento FOR EACH ROW EXECUTE FUNCTION fn_trg_rastreio_pedido_entregue();
  `);
  await db.exec(await Deno.readTextFile(Deno.env.get('TIKTOK_REIMPORT_MIGRATION') ?? new URL('../../drizzle/migrations/0275_tiktok_reimportacao_rotulo.sql', import.meta.url)));
  await db.exec(await Deno.readTextFile(new URL('../../drizzle/migrations/0276_tiktok_preview_coluna_estagio.sql', import.meta.url)));
  return db;
}
const chamar = async (db: PGlite, fn: string) => (await db.query<{ r: any }>(`SELECT ${fn}('sintetico.xlsx',$1::jsonb,'sha-sintetico') r`, [PEDIDOS])).rows[0].r;

Deno.test('TIKTOK-IMPORTA-STATUS: prévia, efeitos oficiais, privacidade e idempotência', async (t) => {
  const db = await banco();
  try {
    const preview = await chamar(db, 'fn_tiktok_status_preview');
    await t.step('agrega e casa sem gravar lote ou efeito', async () => {
      assertEquals(preview.total, 7); assertEquals(preview.casados, 6); assertEquals(preview.nao_encontrados, 1);
      assertEquals(preview.pedidos.find((p: any) => p.order_id === 'TRANS').skus.length, 2);
      assertEquals(preview.pedidos.find((p: any) => p.order_id === 'CANC').sugerir_cancelamento, true);
      assertEquals((await db.query<any>('SELECT count(*)::int n FROM tiktok_status_importacao')).rows[0].n, 0);
      assertEquals((await db.query<any>('SELECT count(*)::int n FROM pedido_eventos')).rows[0].n, 0);
    });
    const aplicado = await chamar(db, 'fn_tiktok_status_aplicar');
    await t.step('aplica trânsito, entrega, alertas e devolução', async () => {
      assertEquals(aplicado.erros, 0); assertEquals(aplicado.aplicados, 6);
      assertEquals((await db.query<any>("SELECT estagio FROM pedidos WHERE id_externo='TIK-TRANS'")).rows[0].estagio, 'em_transporte');
      const entrega = (await db.query<any>("SELECT p.estagio,p.entregue_em,p.entregue_metodo,r.entregue_fonte FROM pedidos p JOIN pedido_rastreamento r ON r.pedido_id=p.id WHERE p.id_externo='TIK-DEL'")).rows[0];
      assertEquals(entrega.estagio, 'entregue'); assertEquals(entrega.entregue_fonte, 'tiktok_planilha'); assertEquals(entrega.entregue_metodo, 'rastreio_tiktok_planilha');
      assert(new Date(entrega.entregue_em).toISOString().startsWith('2026-11-18T23:29'));
      assertEquals((await db.query<any>("SELECT estagio FROM pedidos WHERE id_externo='TIK-CANC'")).rows[0].estagio, 'pre_faturamento');
      assertEquals((await db.query<any>("SELECT count(*)::int n FROM pedido_eventos WHERE descricao LIKE 'Cancelado no TikTok%'")).rows[0].n, 1);
      assertEquals((await db.query<any>("SELECT count(*)::int n FROM pedido_eventos WHERE descricao='Devolução aberta no TikTok — declarar devolução.'")).rows[0].n, 1);
      const dev = (await db.query<any>('SELECT tiktok_status,tiktok_valor_reembolsado FROM devolucao')).rows[0];
      assertEquals(dev.tiktok_status, 'Devolução'); assertEquals(Number(dev.tiktok_valor_reembolsado), 24.9);
      assertEquals((await db.query<any>("SELECT count(*)::int n FROM pedido_rastreamento WHERE codigo_rastreio='OLD-123'")).rows[0].n, 1);
      assertEquals((await db.query<any>("SELECT count(*)::int n FROM pedido_rastreamento WHERE codigo_rastreio='NEW-999'")).rows[0].n, 0);
      assertEquals((await db.query<any>("SELECT count(*)::int n FROM pedido_eventos WHERE descricao LIKE 'Rastreio divergente no TikTok%'")).rows[0].n, 1);
    });
    await t.step('snapshot não tem campos pessoais', async () => {
      const colunas = (await db.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='tiktok_status_importacao_linha'")).rows.map(r => r.column_name);
      for (const proibida of ['cpf_number','cpf_name','phone','recipient','endereco','buyer_username','shipping_information','buyer_message']) assert(!colunas.includes(proibida), proibida);
      const linha = (await db.query<any>("SELECT * FROM tiktok_status_importacao_linha WHERE order_id='TRANS'")).rows[0];
      assertEquals(linha.skus.length, 2); assert(!JSON.stringify(linha).match(/CPF|Recipient|Buyer Username|Buyer Message/));
    });
    const antes = (await db.query<any>('SELECT count(*)::int eventos FROM pedido_eventos')).rows[0].eventos;
    const repetido = await chamar(db, 'fn_tiktok_status_aplicar');
    await t.step('mesmo arquivo não duplica lote nem reaplica efeito', async () => {
      assertEquals(repetido.ja_importado, true);
      assertEquals(repetido.pedidos.find((p: any) => p.order_id === 'TRANS')?.id_externo, 'TIK-TRANS');
      assertEquals((await db.query<any>('SELECT count(*)::int n FROM tiktok_status_importacao')).rows[0].n, 1);
      assertEquals((await db.query<any>('SELECT count(*)::int n FROM tiktok_status_importacao_linha')).rows[0].n, 7);
      assertEquals((await db.query<any>('SELECT count(*)::int eventos FROM pedido_eventos')).rows[0].eventos, antes);
    });
  } finally { await db.close(); }
});
