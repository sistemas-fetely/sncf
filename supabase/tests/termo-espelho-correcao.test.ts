// Runs the actual SQL router/migration in isolated PostgreSQL, never production.
import { PGlite } from "npm:@electric-sql/pglite@0.6.1";
import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
const ler = (path: string) => Deno.readTextFile(new URL(path, import.meta.url));
const TE = '00000000-0000-0000-0000-000000000001';
const DEV = '00000000-0000-0000-0000-000000000002';
const NF = '00000000-0000-0000-0000-000000000003';
const CENTRO = '00000000-0000-0000-0000-000000000004';
const CHAVE = '42261163591078000229550010000010571375502884';

async function preparar() {
  const db = new PGlite();
  await db.exec(await ler('./fixtures/termo-espelho-correcao.sql'));
  await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0147_termo_espelho_correcao_nf.sql') + 'COMMIT;');
  await db.exec(`
    INSERT INTO centro_distribuicao VALUES ('${CENTRO}', 'XPM-SC');
    INSERT INTO termo_entrada VALUES ('${TE}', 'TE-SINTETICO-1057', '${CENTRO}', '2026-12-01');
    INSERT INTO devolucao(id,numero,finalidade,status,nf_dev_numero,nf_devolucao,nf_original_id,criado_em,sem_retorno_fisico,encerrado_em,observacao)
      VALUES ('${DEV}','COR-SINTETICA','refaturar','encerrada','001057','${CHAVE}','${NF}',now(),true,now(),'Observação anterior');
    INSERT INTO nfs_emitidas VALUES ('${NF}','000909','autorizada',NULL,NULL),
      ('00000000-0000-0000-0000-000000000005','001057','autorizada',NULL,NULL);
    INSERT INTO xpm_termo_linha
      SELECT '${TE}', '1057', NULL, 'SKU-'||n, 10 FROM generate_series(1,15) n;
    INSERT INTO movimentacao_estoque(sku,quantidade,origem,referencia,nf_saida_id,condicao,centro_id,motivo)
      SELECT 'SKU-'||n, -10, 'nf_saida', 'NF-909','${NF}','sadio','${CENTRO}','venda' FROM generate_series(1,15) n;
    INSERT INTO movimentacao_estoque(sku,quantidade,origem,referencia,nf_saida_id,condicao,centro_id,motivo)
      SELECT 'SKU-'||n, 10, 'estorno_nf_cancelada', 'ESTORNO-NF-909','${NF}','sadio','${CENTRO}','venda' FROM generate_series(1,15) n;
    INSERT INTO movimentacao_estoque(sku,quantidade,origem,referencia,condicao,centro_id,motivo)
      SELECT 'SKU-'||n, 10, 'xpm_termo', 'TE-SINTETICO-1057','sadio','${CENTRO}','recebimento_importacao' FROM generate_series(1,15) n;
  `);
  return db;
}
type Resultado = { detalhe: { resultado: string }[]; devolucoes_recebidas: number; retornos_sem_devolucao: number };
async function rotear(db: PGlite) {
  const r = await db.query<{ resultado: Resultado }>(`SELECT fn_termo_rotear_devolucao('${TE}') resultado`);
  return r.rows[0].resultado;
}

Deno.test('NF 1057 sintética: 15 linhas zeradas, nenhuma tarefa criada e COR não reaberta', async () => {
  const db = await preparar();
  try {
    assertEquals((await db.query('SELECT sum(quantidade)::int saldo FROM movimentacao_estoque')).rows, [{ saldo: 150 }]);
    const r = await rotear(db);
    assertEquals(r.detalhe[0].resultado, 'termo_espelho_correcao');
    assertEquals(r.devolucoes_recebidas, 0);
    assertEquals(r.retornos_sem_devolucao, 0);
    assertEquals((await db.query("SELECT coalesce(sum(quantidade),0)::int saldo FROM movimentacao_estoque WHERE referencia='TE-SINTETICO-1057'")).rows, [{ saldo: 0 }]);
    assertEquals((await db.query('SELECT sum(quantidade)::int saldo FROM movimentacao_estoque')).rows, [{ saldo: 0 }]);
    assertEquals((await db.query('SELECT count(*)::int n FROM sncf_tarefas')).rows, [{ n: 0 }]);
    const cor = await db.query<{ status: string; sem_retorno_fisico: boolean; encerrada: boolean; observacao: string }>('SELECT status,sem_retorno_fisico,encerrado_em IS NOT NULL encerrada,observacao FROM devolucao');
    assertEquals(cor.rows[0].status, 'encerrada');
    assertEquals(cor.rows[0].sem_retorno_fisico, true);
    assertEquals(cor.rows[0].encerrada, true);
    assert(cor.rows[0].observacao.includes('Termo XPM TE-SINTETICO-1057 (espelho da NF 1057) — sem movimento de estoque'));
    const primeira = cor.rows[0].observacao;
    await rotear(db);
    assertEquals((await db.query<{ observacao: string }>('SELECT observacao FROM devolucao')).rows[0].observacao, primeira);
  } finally { await db.close(); }
});

Deno.test('espelho conclui NF FALTANTE e RETORNO SEM DEVOLUÇÃO apenas do documento/termo', async () => {
  const db = await preparar();
  try {
    await db.exec(`INSERT INTO sncf_tarefas(processo_id,status,titulo) VALUES
      ('${TE}','pendente','NF FALTANTE 001057 — Termo TE-SINTETICO-1057'),
      ('${TE}','em_andamento','RETORNO SEM DEVOLUÇÃO — documento 1057 — Termo TE-SINTETICO-1057'),
      ('${TE}','pendente','NF FALTANTE 888 — Termo TE-SINTETICO-1057'),
      ('00000000-0000-0000-0000-000000000099','pendente','NF FALTANTE 1057 — Termo OUTRO');`);
    await rotear(db);
    assertEquals((await db.query("SELECT count(*)::int n FROM sncf_tarefas WHERE status='concluida'")).rows, [{ n: 2 }]);
    assertEquals((await db.query("SELECT count(*)::int n FROM sncf_tarefas WHERE status='pendente'")).rows, [{ n: 2 }]);
  } finally { await db.close(); }
});

for (const documento of ['1057', CHAVE]) {
  Deno.test(`espelho resolve pela chave em nf_devolucao (${documento.length === 44 ? 'chave completa' : 'número extraído'})`, async () => {
    const db = await preparar();
    try {
      await db.exec(`UPDATE devolucao SET nf_dev_numero=NULL; UPDATE xpm_termo_linha SET nf_numero='${documento}';`);
      assertEquals((await rotear(db)).detalhe[0].resultado, 'termo_espelho_correcao');
      assertEquals((await db.query("SELECT count(*)::int n FROM movimentacao_estoque WHERE origem='xpm_termo'")).rows, [{ n: 0 }]);
    } finally { await db.close(); }
  });
}

Deno.test('correção sem estorno não é espelho', async () => {
  const db = await preparar();
  try {
    await db.exec("DELETE FROM movimentacao_estoque WHERE origem='estorno_nf_cancelada'");
    assertEquals((await rotear(db)).detalhe[0].resultado, 'retorno_sem_devolucao');
    assertEquals((await db.query("SELECT sum(quantidade)::int saldo FROM movimentacao_estoque WHERE referencia='TE-SINTETICO-1057'")).rows, [{ saldo: 150 }]);
  } finally { await db.close(); }
});

Deno.test('estorno parcial não é espelho', async () => {
  const db = await preparar();
  try {
    await db.exec("UPDATE movimentacao_estoque SET quantidade=5 WHERE origem='estorno_nf_cancelada' AND sku='SKU-1'");
    assertEquals((await rotear(db)).detalhe[0].resultado, 'retorno_sem_devolucao');
  } finally { await db.close(); }
});

Deno.test('devolução real já recebida mantém o ramo anterior, nunca termo espelho', async () => {
  const db = await preparar();
  try {
    await db.exec(`UPDATE devolucao SET finalidade='devolucao', sem_retorno_fisico=false, recebido_em=now(),
      nf_original_id='00000000-0000-0000-0000-000000000005'`);
    assertEquals((await rotear(db)).detalhe[0].resultado, 'ja_recebida');
  } finally { await db.close(); }
});

Deno.test('migração preserva byte a byte todos os ramos de devolução real/reabertura', async () => {
  const db = new PGlite();
  try {
    await db.exec(await ler('./fixtures/termo-espelho-correcao.sql'));
    const lerFonte = async () => (await db.query<{ fonte: string }>("SELECT prosrc fonte FROM pg_proc WHERE proname='fn_termo_rotear_devolucao'")).rows[0].fonte;
    const original = await lerFonte();
    await db.exec('BEGIN;' + await ler('../../drizzle/migrations/0147_termo_espelho_correcao_nf.sql') + 'COMMIT;');
    const atual = await lerFonte();
    const inicio = '    -- (b) NF de devolução vinculada';
    assertEquals(atual.slice(atual.indexOf(inicio)), original.slice(original.indexOf(inicio)));
  } finally { await db.close(); }
});