// MESA-SP-ETIQUETA-FETELY-ZPL (02/12/2026): etiqueta Fetely (entrega/volume/retirada) e DANFE Simplificado –
// Etiqueta em ZPL para a Zebra via QZ, mesmo conteúdo da versão HTML de impressaoMesa.ts (que fica como fallback).
// 100×150 mm a 8 dpmm (^PW800 ^LL1200), UTF-8 com ^CI28. Sem telefone nem documento do cliente.
import type { DadosImpressao, EnderecoImpressao } from "@/pages/logistica/expedicao-sp/tipos";
import type { DanfeEtiqueta } from "@/pages/logistica/expedicao-sp/impressaoMesa";

const LARG = 740;
const X = 30;

/** Texto seguro para ^FD: tira ^ e ~ (prefixos de comando ZPL), caracteres de controle e espaços repetidos. */
export function textoZpl(v: unknown): string {
  return String(v ?? "").replace(/[\^~]/g, " ").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
}
const t = (v: string | null | undefined) => textoZpl(v);

/** Separa um ZPL em blocos ^XA…^XZ (uma etiqueta/página cada). */
export function blocosZpl(zpl: string): string[] {
  return zpl.match(/\^XA[\s\S]*?\^XZ/g) ?? [];
}

class Pagina {
  z: string[] = ["^XA", "^CI28", "^PW800", "^LL1200", "^LH0,0"];
  y = 30;
  /** Texto com quebra automática (^FB); avança o cursor pelas linhas estimadas. */
  texto(s: string, h: number, maxLinhas = 1, opts: { x?: number; larg?: number; alinha?: "L" | "C" | "R"; avanca?: boolean } = {}) {
    const larg = opts.larg ?? LARG;
    const porLinha = Math.max(1, Math.floor(larg / (h * 0.52)));
    const linhas = Math.min(maxLinhas, Math.max(1, Math.ceil(s.length / porLinha)));
    this.z.push(`^FO${opts.x ?? X},${this.y}^FB${larg},${maxLinhas},2,${opts.alinha ?? "L"}^A0N,${h},${h}^FD${s}^FS`);
    if (opts.avanca !== false) this.y += linhas * (h + 2) + 8;
  }
  rotulo(s: string) {
    this.texto(s, 22);
    this.y -= 6;
    this.z.push(`^FO${X},${this.y}^GB${LARG},2,2^FS`);
    this.y += 10;
  }
  fim() { this.z.push("^XZ"); return this.z.join("\n"); }
}

function linhasDe(e: EnderecoImpressao): string[] {
  const rua = [t(e.logradouro), t(e.numero)].filter(Boolean).join(", ");
  const cidade = [t(e.cidade), t(e.uf)].filter(Boolean).join(" / ");
  return [rua, t(e.complemento), t(e.bairro), cidade].filter(Boolean);
}

const totalVolumes = (d: DadosImpressao) => Math.max(1, Math.floor(d.volumes ?? 1));

function modal(d: DadosImpressao, comServico: boolean): string {
  const base = t(d.modal) || "—";
  if (!comServico || !d.servico_correios) return base;
  const cli = d.servico_cliente && d.servico_cliente !== d.servico_correios ? ` (cliente: ${t(d.servico_cliente)})` : "";
  return `${base} · ${t(d.servico_correios)}${cli}`;
}

/** Etiqueta Fetely: um bloco ^XA…^XZ por volume. `comServico` = false tira PAC/SEDEX do rodapé (modal não Correios). */
export function montarEtiquetaFetelyZpl(d: DadosImpressao, opts: { faixa?: string; comServico?: boolean } = {}): string {
  const n = totalVolumes(d);
  const dest = d.destinatario, r = d.remetente;
  const um = (x: number) => {
    const p = new Pagina();
    if (opts.faixa) {
      p.z.push(`^FO${X},${p.y}^GB${LARG},90,5^FS`);
      p.y += 22; p.texto(t(opts.faixa), 48, 1, { alinha: "C" }); p.y += 12;
    }
    p.rotulo("DESTINATÁRIO");
    p.texto(t(dest.nome) || "—", 46, 2);
    for (const l of linhasDe(dest)) p.texto(l, 34, 2);
    if (t(dest.cep)) { p.y += 6; p.texto(`CEP ${t(dest.cep)}`, 70); }
    p.y += 10;
    p.rotulo("REMETENTE");
    p.texto(t(r.nome) || "FETELY", 28, 1);
    if (r.completo) for (const l of linhasDe(r)) p.texto(l, 24, 1);
    if (t(r.cep)) p.texto(`CEP ${t(r.cep)}`, 24);
    if (r.completo && t(r.telefone)) p.texto(`Tel.: ${t(r.telefone)}`, 24);
    // Rodapé ancorado embaixo
    p.y = Math.max(p.y + 10, 890);
    p.z.push(`^FO${X},${p.y}^GB${LARG},4,4^FS`);
    p.y += 18;
    p.texto(`Pedido: ${t(d.pedido)}`, 30, 1, { larg: 360, avanca: false });
    p.texto(`NF: ${t(d.nf) || "—"}`, 30, 1, { x: X + 380, larg: 360 });
    p.texto(`Modal: ${modal(d, opts.comServico !== false)}`, 30, 2);
    p.texto(`Volume ${x} de ${n}`, 64);
    return p.fim();
  };
  return Array.from({ length: n }, (_, i) => um(i + 1)).join("\n");
}

const fmtDoc = (v: string | null) => {
  const d = (v ?? "").replace(/\D/g, "");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return t(v) || "—";
};
const fmtDataHora = (v: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");

/** DANFE Simplificado – Etiqueta (NT 2020.004): 1 página; chave em CODE128 subset C (^BC + ">;"). */
export function montarDanfeEtiquetaZpl(n: DanfeEtiqueta): string {
  const chave = n.chave_acesso.replace(/\D/g, "");
  const grupos = chave.match(/.{1,4}/g)?.join(" ") ?? "";
  const tp = n.tipo_operacao === "0" ? "0 - Entrada" : n.tipo_operacao === "1" ? "1 - Saída" : "—";
  const valor = n.valor_total != null ? Number(n.valor_total).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";
  const p = new Pagina();
  p.z.push(`^FO${X},${p.y}^GB${LARG},70,4^FS`);
  p.y += 20; p.texto("DANFE SIMPLIFICADO - ETIQUETA", 34, 1, { alinha: "C" }); p.y += 12;
  p.rotulo("CHAVE DE ACESSO");
  p.z.push(`^FO${X + 90},${p.y}^BY2,3,120^BCN,120,N,N,N,N^FD>;${chave}^FS`);
  p.y += 132;
  p.texto(grupos, 28, 2, { alinha: "C" });
  p.texto(`Protocolo de autorização: ${t(n.protocolo)}`, 26, 2);
  p.texto(fmtDataHora(n.protocolo_data), 26);
  if (n.tipo_emissao && n.tipo_emissao !== "1") p.texto(`EMITIDA EM CONTINGÊNCIA (tpEmis ${t(n.tipo_emissao)})`, 30, 2);
  p.texto(`Tipo: ${tp} · Nº ${t(n.numero) || "—"} · Série ${t(n.serie) || "—"}`, 26, 2);
  p.texto(`Emissão: ${fmtDataHora(n.data_emissao)}`, 26);
  p.y += 6;
  p.rotulo("EMITENTE");
  p.texto(t(n.emitente.nome) || "—", 28, 2);
  p.texto(`CNPJ ${fmtDoc(n.emitente.cnpj)} · IE ${t(n.emitente.ie) || "—"} · UF ${t(n.emitente.uf) || "—"}`, 24, 2);
  p.y += 6;
  p.rotulo("DESTINATÁRIO");
  p.texto(t(n.destinatario.nome) || "—", 28, 2);
  const tipoDoc = (n.destinatario.documento ?? "").replace(/\D/g, "").length === 11 ? "CPF" : "CNPJ";
  p.texto(`${tipoDoc} ${fmtDoc(n.destinatario.documento)}${n.destinatario.ie ? ` · IE ${t(n.destinatario.ie)}` : ""} · UF ${t(n.destinatario.uf) || "—"}`, 24, 2);
  p.y += 10;
  p.texto(`Valor total da NF: ${valor}`, 36, 1, { alinha: "R" });
  return p.fim();
}
