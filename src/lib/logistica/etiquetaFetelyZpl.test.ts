import { describe, expect, it } from "vitest";
import { blocosZpl, montarDanfeEtiquetaZpl, montarEtiquetaFetelyZpl } from "./etiquetaFetelyZpl";
import type { DadosImpressao } from "@/pages/logistica/expedicao-sp/tipos";
import type { DanfeEtiqueta } from "@/pages/logistica/expedicao-sp/impressaoMesa";

const end = { nome: "João Ação", logradouro: "Rua das Flores", numero: "10", complemento: null, bairro: "Centro", cidade: "São Paulo", uf: "SP", cep: "01001-000", telefone: "11999998888" };
const dados = (over: Partial<DadosImpressao> = {}): DadosImpressao => ({
  pedido: "VD-0001", canal: null, nf: "123", modal: "Correios", servico_correios: "SEDEX", servico_cliente: "PAC",
  frete_cliente_valor: null, frete_gratis: null, volumes: 3, peso_kg: 1,
  destinatario: { ...end, documento: "12345678901" }, remetente: { ...end, nome: "Fetely", completo: true }, itens: [], ...over,
});
const danfe: DanfeEtiqueta = {
  chave_acesso: "35261212345678000199550010000012071000012345", protocolo: "135260000000001", protocolo_data: null,
  tipo_operacao: "1", tipo_emissao: "1", numero: "1207", serie: "1", data_emissao: null,
  emitente: { nome: "Fetely", cnpj: "12345678000199", ie: "1", uf: "SP" }, destinatario: { nome: "João", documento: "12345678901", ie: null, uf: "SP" }, valor_total: "10",
};

describe("etiqueta Fetely ZPL", () => {
  it("gera um bloco por volume", () => {
    expect(blocosZpl(montarEtiquetaFetelyZpl(dados()))).toHaveLength(3);
    expect(blocosZpl(montarEtiquetaFetelyZpl(dados({ volumes: null })))).toHaveLength(1);
  });
  it("mostra a faixa só na retirada", () => {
    expect(montarEtiquetaFetelyZpl(dados(), { faixa: "RETIRADA NO BALCÃO" })).toContain("RETIRADA NO BALCÃO");
    expect(montarEtiquetaFetelyZpl(dados())).not.toContain("RETIRADA");
  });
  it("preserva acento com ^CI28", () => {
    const z = montarEtiquetaFetelyZpl(dados());
    expect(z).toContain("^CI28");
    expect(z).toContain("João Ação");
  });
  it("não leva telefone nem documento do cliente", () => {
    const z = montarEtiquetaFetelyZpl(dados({ remetente: { ...end, nome: "Fetely", completo: false } }));
    expect(z).not.toContain("11999998888");
    expect(z).not.toContain("12345678901");
  });
  it("^ ou ~ no nome não quebra o ZPL", () => {
    const z = montarEtiquetaFetelyZpl(dados({ volumes: 1, destinatario: { ...end, nome: "Ana ^XZ~JA Lima", documento: null } }));
    expect(blocosZpl(z)).toHaveLength(1);
    expect(z.match(/\^XZ/g)).toHaveLength(1);
    expect(z).not.toContain("~");
  });
  it("serviço só quando comServico", () => {
    expect(montarEtiquetaFetelyZpl(dados())).toContain("SEDEX");
    expect(montarEtiquetaFetelyZpl(dados(), { comServico: false })).not.toContain("SEDEX");
  });
});

describe("DANFE etiqueta ZPL", () => {
  it("chave em CODE128 subset C e legível em grupos de 4", () => {
    const z = montarDanfeEtiquetaZpl(danfe);
    expect(blocosZpl(z)).toHaveLength(1);
    expect(z).toContain(`^BCN,120,N,N,N,N^FD>;${danfe.chave_acesso}^FS`);
    expect(z).toContain("3526 1212 3456");
  });
  it("aviso de contingência só quando tpEmis ≠ 1", () => {
    expect(montarDanfeEtiquetaZpl(danfe)).not.toContain("CONTINGÊNCIA");
    expect(montarDanfeEtiquetaZpl({ ...danfe, tipo_emissao: "9" })).toContain("EMITIDA EM CONTINGÊNCIA");
  });
});
