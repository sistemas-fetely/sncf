import { describe, expect, it } from 'vitest';
import { csvBloqueadosTitulo, bloqueiosDaLinha, motivoBloqueioAnuncioNovo, familiasPorTitulo, coresAnunciadasFora } from './mlAnuncioNovo';

const tipos = [{ slug: 'ml_classico', texto: 'Clássico' }, { slug: 'ml_premium', texto: 'Premium' }];
describe('Anunciar em massa — regras da tela', () => {
  it('título acima de 60 bloqueia; 60 libera', () => {
    expect(bloqueiosDaLinha([], 'x'.repeat(61), tipos, { ml_classico: 1, ml_premium: 1 })).toEqual(["nome comercial com 61 caracteres (máx. 60) — preencha o 'Nome comercial Meli' na planilha do catálogo"]);
    expect(bloqueiosDaLinha(['título com 70 caracteres (máx. 60)'], 'x'.repeat(60), tipos, { ml_classico: 1, ml_premium: 1 })).toEqual([]);
  });
  it('sem preço só bloqueia o tipo escolhido', () => {
    expect(bloqueiosDaLinha([], 'ok', tipos.slice(0, 1), { ml_classico: 1, ml_premium: null })).toEqual([]);
    expect(bloqueiosDaLinha([], 'ok', tipos, { ml_classico: 1, ml_premium: null })).toEqual(['sem preço Premium']);
  });
  it('mantém os demais bloqueios do servidor', () => {
    expect(bloqueiosDaLinha(['sem foto da variante'], 'ok', [], {})).toEqual(['sem foto da variante']);
  });
  it('modelo usado uma vez não gera de novo', () => {
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: true, marcados: 3, marcadosBloqueados: 0 })).toMatch(/já foi usado/);
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: false, marcados: 0, marcadosBloqueados: 0 })).toBe('Nenhum produto marcado.');
    expect(motivoBloqueioAnuncioNovo({ temModelo: true, modeloUsado: false, marcados: 2, marcadosBloqueados: 0 })).toBeNull();
  });
});

const azul = { sku: '01010', aba: 'Velas', categoria_path: 'Velas', titulo: 'Vela Frost Glow Nº 0 - 5cm - 1un - Fetély', cor_variacao: 'Azul', precos: { ml_classico: 10.59, ml_premium: 11.09 } };
const verde = { ...azul, sku: '01020', cor_variacao: 'Verde' };
describe('Famílias por cor', () => {
  it('01010 e 01020 compartilham família por categoria e título', () => {
    expect(familiasPorTitulo([verde, azul])[0].cores.map(l => l.sku)).toEqual(['01010', '01020']);
    expect(familiasPorTitulo([azul, verde])).toHaveLength(1);
  });
  it('duas cores com mesmo Varia por bloqueiam a família', () => {
    expect(familiasPorTitulo([azul, { ...verde, cor_variacao: ' azul ' }])[0].bloqueios).toEqual(['cores com o mesmo valor em Varia por:  azul ']);
  });
  it('cor vazia bloqueia mesmo família de uma cor', () => {
    expect(familiasPorTitulo([{ ...azul, cor_variacao: '' }])[0].bloqueios).toEqual(['cor vazia em Varia por']);
  });
  it('preços diferentes avisam sem bloquear', () => {
    const f = familiasPorTitulo([azul, { ...verde, precos: { ml_classico: 12, ml_premium: 13 } }])[0];
    expect(f.precoDiferente).toBe(true); expect(f.bloqueios).toEqual([]);
  });
  it('família de uma cor fica simples', () => {
    const f = familiasPorTitulo([azul])[0];
    expect(f.cores).toHaveLength(1); expect(f.bloqueios).toEqual([]); expect(f.precoDiferente).toBe(false);
  });
  it('título com cor ou outra categoria não agrupa', () => {
    expect(familiasPorTitulo([azul, { ...verde, titulo: 'Vela Frost Glow Verde Nº 0 - 5cm - 1un - Fetély' }])).toHaveLength(2);
    expect(familiasPorTitulo([azul, { ...verde, categoria_path: 'Outra' }])).toHaveLength(2);
  });
  it('aviso conta SKUs já anunciados fora do grupo uma vez, sem incluir outra família', () => {
    expect(coresAnunciadasFora(azul, [
      { ...verde, titulo_anuncio: 'Título antigo Verde' }, { ...verde, titulo_anuncio: 'Título antigo Premium' },
      { ...azul, titulo_anuncio: azul.titulo }, { ...verde, sku: 'outro', categoria_path: 'Outra', titulo_anuncio: 'Antigo' },
    ])).toBe(1);
  });
});

it('edição válida elimina bloqueio comercial longo sem eliminar bloqueio de foto', () => {
  expect(bloqueiosDaLinha(["nome comercial com 77 caracteres (máx. 60)", 'sem foto da variante'], 'Nome editado', [], {}, true)).toEqual(['sem foto da variante']);
});
it('CSV preserva código, nome, comprimento e sugestão vazia', () => {
  expect(csvBloqueadosTitulo([{ cod_cadastro: '01474', nome_comercial: 'x'.repeat(77) }]).split('\r\n')[1]).toBe('"01474";"' + 'x'.repeat(77) + '";"77";""');
});
