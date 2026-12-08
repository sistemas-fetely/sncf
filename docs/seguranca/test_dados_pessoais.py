import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('dados_pessoais', Path(__file__).with_name('dados-pessoais.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class StagingTest(unittest.TestCase):
    def test_scoped_action_matrix_and_unique_keys(self):
        rows = module.proposals([])
        for kind, objects in [('tabela', module.TABLES), ('bucket', module.BUCKETS)]:
            for obj in objects:
                self.assertEqual({r['acao'] for r in rows if r['tipo'] == kind and r['objeto'] == obj}, set(module.ACTIONS))
        keys = [(r['tipo'], r['objeto'], r['acao'], r['tela_slug']) for r in rows]
        self.assertEqual(len(keys), len(set(keys)))
        self.assertEqual({r['area'] for r in rows}, {'dados_pessoais'})

    def test_existing_ged_management_gate_is_preserved(self):
        for row in module.proposals([]):
            if row['tipo'] == 'tabela' and row['objeto'].startswith('ged_') and row['acao'] in ('editar', 'apagar'):
                self.assertEqual(row['recomendacao'], 'ja_travado')

    def test_unknown_wns_writers_are_not_claimed_service_only(self):
        for row in module.proposals([]):
            if row['objeto'] in ('wns_pedidos', 'wns_linhas') and row['acao'] != 'ler':
                self.assertEqual(row['recomendacao'], 'saida_b')

    def test_sql_only_inserts_staging_and_is_idempotent(self):
        sql = module.sql(module.proposals([]))
        self.assertEqual(sql.count('INSERT INTO public.'), 1)
        self.assertIn('INSERT INTO public.seguranca_mapa_proposta(', sql)
        self.assertIn('WHERE NOT EXISTS', sql)
        self.assertIn('p.area=v.area', sql)
        for forbidden in ('leitura_tabela_tela', 'escrita_tabela_tela', 'storage_bucket_tela', 'CREATE POLICY', 'ALTER TABLE', 'DELETE FROM', 'UPDATE public.'):
            self.assertNotIn(forbidden, sql)

    def test_prefetch_does_not_grant_ti_dashboard_access(self):
        use = dict(tipo='tabela', objeto='ged_documentos', acao='ler',
                   arquivo='src/components/ged/PastaDetalhe.tsx:936',
                   telas={'null': ['/admin'], 'tela.ti_dashboard': ['/ti'], 'tela.ti_ged': ['/ti/ged']})
        rows = module.proposals([use])
        self.assertEqual({r['tela_slug'] for r in rows if r['objeto'] == 'ged_documentos' and r['acao'] == 'ler'}, {'tela.ti_ged'})


if __name__ == '__main__':
    unittest.main()