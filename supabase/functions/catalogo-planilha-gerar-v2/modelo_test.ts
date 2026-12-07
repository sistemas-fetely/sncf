import { assertEquals, assert } from 'jsr:@std/assert@1';
import { XLSX, colsCatalogo, montarAba } from './modelo.ts';
import { mapearCabecalhosCatalogo, somenteLeitura } from '../_shared/catalogo-planilha/comparacao.ts';

Deno.test('exportação v2: nova ordem, cor específica e fórmulas LEN da célula ao lado sobrevivem ao XLSX', () => {
  const cols = colsCatalogo([]);
  const ws = montarAba(cols,[{cod_cadastro:'01234',nome_comercial_ml:'Nome Meli',cor_shopee:'Texture Metallic Gradient'}, {cod_cadastro:'01235'}]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,'Catálogo');
  const bytes = XLSX.write(wb,{type:'array',bookType:'xlsx'});
  const lido = XLSX.read(bytes,{type:'array',cellFormula:true}).Sheets['Catálogo'];
  const indice = cols.findIndex(c => c[0] === 'meta_descricao');
  assertEquals(cols.slice(indice).map(c => c[1]),['Meta descrição','Descrição Tecnica','Descrição Comercial','Nome Comercial - Meli.','Caracteres - Nome Meli - até 60','Agrupamento Meli','Nome Cor - Shopee','Caracteres - Cor Shopee - até 30']);
  for (const [aux,fonte,esperado] of [['_caracteres_nome_meli','nome_comercial_ml',9],['_caracteres_cor_shopee','cor_shopee',25]] as const) {
    const c = cols.findIndex(x => x[0] === aux), anterior = cols.findIndex(x => x[0] === fonte);
    assertEquals(c,anterior+1);
    for (const r of [4,5]) {
      const cel = lido[XLSX.utils.encode_cell({r,c})];
      assertEquals(cel.f,`LEN(${XLSX.utils.encode_cell({r,c:anterior})})`);
      assertEquals(cel.v,r === 4 ? esperado : 0);
    }
  }
  const c = cols.findIndex(x => x[0] === 'cor_shopee');
  assertEquals(lido[XLSX.utils.encode_cell({r:4,c})].v,'Texture Metallic Gradient');
  const slugs = mapearCabecalhosCatalogo(cols.map(c=>c[0]),[cols.map(c=>c[2]),cols.map(c=>c[1])]);
  assertEquals(slugs[c],'cor_shopee');
  assert(slugs.filter(s=>s.includes('caracteres')).every(somenteLeitura));
});