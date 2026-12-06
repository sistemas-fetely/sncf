import { describe, it, expect } from 'vitest';
import { tipoBloqueioMl, resumoBloqueiosMl, correspondeFiltroMl, categoriasDoModeloMl } from './mlBloqueioTipo';

const linhas = [
  { motivos: [] },
  { motivos: ['título com 72 caracteres (máx. 60)', 'sem foto da variante'] },
  { motivos: ['sem preço Clássico', 'sem preço Premium'] },
  { motivos: ['falta Marca na categoria Velas', 'falta Modelo na categoria Velas', 'sem dimensões de embalagem'] },
  { motivos: ['nomes comerciais diferentes na família'] },
];
describe('tipos de bloqueio do ML', () => {
  it('classifica pelo prefixo; família vai para Outros', () => {
    expect(tipoBloqueioMl('falta Marca na categoria Velas')).toBe('atributo');
    expect(tipoBloqueioMl('nomes comerciais diferentes na família')).toBe('outros');
    expect(tipoBloqueioMl('sem preço Premium')).toBe('preco');
  });
  it('cards somam: prontos + bloqueados = elegíveis; produto conta uma vez por tipo', () => {
    const r = resumoBloqueiosMl(linhas);
    expect([r.elegiveis, r.prontos, r.bloqueados]).toEqual([5, 1, 4]);
    expect(r.porTipo).toEqual({ titulo: 1, foto: 1, preco: 1, dimensoes: 1, atributo: 1, outros: 1 });
    expect(r.atributos).toEqual([{ nome: 'Marca', qtd: 1 }, { nome: 'Modelo', qtd: 1 }]);
  });
  it('filtro por tipo', () => {
    expect(linhas.filter(l => correspondeFiltroMl(l.motivos, 'preco'))).toHaveLength(1);
    expect(linhas.filter(l => correspondeFiltroMl(l.motivos, 'bloqueados'))).toHaveLength(4);
    expect(linhas.filter(l => correspondeFiltroMl(l.motivos, 'prontos'))).toHaveLength(1);
  });
  it('Fotos da categoria e foto da variante contam uma vez em Sem foto, nunca em Atributo faltando', () => {
    const motivos = ['sem foto da variante', 'falta Fotos na categoria Velas'];
    expect(tipoBloqueioMl('falta Fotos na categoria Velas')).toBe('foto');
    const r = resumoBloqueiosMl([{ motivos }]);
    expect(r.porTipo.foto).toBe(1);
    expect(r.porTipo.atributo).toBe(0);
    expect(r.atributos).toEqual([]);
    expect(correspondeFiltroMl(motivos, 'foto')).toBe(true);
    expect(correspondeFiltroMl(motivos, 'atributo')).toBe(false);
  });
  it('preserva outros atributos quando Fotos aparece no mesmo produto', () => {
    const r = resumoBloqueiosMl([{ motivos: ['falta Fotos na categoria Velas', 'falta Kit de fábrica na categoria Velas', 'falta Quantidade de peças na categoria Velas'] }]);
    expect(r.porTipo.foto).toBe(1);
    expect(r.porTipo.atributo).toBe(1);
    expect(r.atributos).toEqual([{ nome: 'Kit de fábrica', qtd: 1 }, { nome: 'Quantidade de peças', qtd: 1 }]);
  });
  it('categorias do modelo: faltam e abas vazias', () => {
    const abas = [{ nome: 'Velas', categoria: 'Festas > Velas' }, { nome: 'Copos', categoria: 'Casa > Copos' }];
    const r = categoriasDoModeloMl(abas, [{ categoria_path: 'Festas > Velas' }], [{ categoria_path: 'Casa > Pratos', qtd: 3 }]);
    expect(r.faltam).toEqual([{ categoria_path: 'Casa > Pratos', qtd: 3 }]);
    expect(r.abasVazias.map(a => a.nome)).toEqual(['Copos']);
  });
});
import { bloqueiosDaLinha } from './mlAnuncioNovo';
describe('filtro com Agrupar por cor', () => {
  const servidor = ['nomes comerciais diferentes na família', 'sem foto da variante'];
  const tipos = [{ slug: 'ml_classico', texto: 'Clássico' }];
  const montar = (agrupar: boolean) => [{ motivos: bloqueiosDaLinha(servidor.filter(b => agrupar || !b.startsWith('nomes comerciais diferentes')), 'Vela Lumier', tipos, { ml_classico: 10 }, false) }];
  it('ligado: família entra em Outros e a foto continua filtrável', () => {
    const l = montar(true);
    expect(l.filter(x => correspondeFiltroMl(x.motivos, 'outros'))).toHaveLength(1);
    expect(l.filter(x => correspondeFiltroMl(x.motivos, 'foto'))).toHaveLength(1);
  });
  it('desligado: sem bloqueio de família, foto continua filtrável', () => {
    const l = montar(false);
    expect(resumoBloqueiosMl(l).porTipo.outros).toBe(0);
    expect(l.filter(x => correspondeFiltroMl(x.motivos, 'foto'))).toHaveLength(1);
  });
});
