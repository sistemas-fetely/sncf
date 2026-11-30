export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return entities[char] ?? char;
});
export interface AcertoEmail {
  numero: string; competencia: string; periodo_inicio: string | null;
  periodo_fim: string | null; valor_total: number;
}
export interface TituloEmail {
  valor_bruto: number; data_vencimento_atual: string | null; tipo_pagamento: string | null;
  link_pagamento: string | null; pix_txid: string | null; linha_digitavel: string | null;
}
export interface ContaEmail {
  nome_exibicao: string | null; banco: string | null; numero_conta: string | null;
}
export interface DadosEmail {
  contexto: string | null; assunto: string | null; numeroNf: string; pedidoRef: string;
  cliente: string | null; emitenteCnpj?: string | null; acerto?: AcertoEmail;
  titulo?: TituloEmail | null; conta?: ContaEmail | null;
}
const dataBr = (data: string | null) => data ? data.slice(0, 10).split("-").reverse().join("/") : "—";
export function cobrancaAcerto(dados: DadosEmail) {
  const titulo = dados.titulo;
  const pagamento = titulo?.link_pagamento?.trim() ?? "";
  const pix = titulo?.tipo_pagamento === "pix";
  const linkPix = pix && /^https?:\/\//i.test(pagamento) ? pagamento : null;
  return {
    valor: titulo?.valor_bruto ?? dados.acerto?.valor_total ?? 0,
    vencimento: titulo?.data_vencimento_atual ?? null,
    forma: titulo?.tipo_pagamento ?? null,
    linkPix,
    copiaCola: pix && !linkPix && pagamento ? pagamento : null,
    chave: pix && !linkPix ? dados.emitenteCnpj?.replace(/\D/g, "") || null : null,
    conta: pix && !linkPix ? dados.conta ?? null : null,
    linhaBoleto: titulo?.tipo_pagamento === "boleto" ? titulo.linha_digitavel : null,
  };
}
export function montarEmailNf(dados: DadosEmail) {
  const primeiroNome = String(dados.cliente ?? "").trim().split(/\s+/)[0];
  const saudacao = primeiroNome ? `Olá, ${primeiroNome}!` : "Olá!";
  const abertura = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">`;
  if (dados.contexto !== "acerto_consignado") {
    const frase = `Obrigado pela sua compra na Fetély. Segue em anexo a nota fiscal nº ${dados.numeroNf} (PDF e XML), referente ao pedido ${dados.pedidoRef}.`;
    return {
      assunto: `Fetély - Sua nota fiscal - Pedido ${dados.pedidoRef}`,
      html: abertura + `<p>${escapeHtml(saudacao)}</p><p>${escapeHtml(frase)}</p>` +
        `<p style="color:#777;font-size:12px">Mensagem automática — Fetély.</p></div>`,
      text: `${saudacao}\n\n${frase}\n\nMensagem automática — Fetély.`,
      template: "nf-cliente-balcao",
    };
  }
  if (!dados.acerto) throw new Error("Acerto consignado não encontrado para o e-mail da NF.");
  if (!dados.assunto?.trim()) throw new Error("E-mail do acerto sem assunto na fila.");
  const acerto = dados.acerto;
  const competencia = `${acerto.competencia.slice(5, 7)}/${acerto.competencia.slice(0, 4)}`;
  const periodo = acerto.periodo_inicio && acerto.periodo_fim
    ? `${dataBr(acerto.periodo_inicio).slice(0, 5)}–${dataBr(acerto.periodo_fim).slice(0, 5)}` : "—";
  const frase = `Segue a NF nº ${dados.numeroNf} referente ao acerto de consignação ${acerto.numero} (competência ${competencia}, período ${periodo}).`;
  const cobranca = cobrancaAcerto(dados);
  const valor = cobranca.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const forma = cobranca.forma === "pix" ? "PIX" : cobranca.forma === "boleto" ? "Boleto" : cobranca.forma ?? "—";
  const linhas = [`Valor: ${valor}`, `Vencimento: ${dataBr(cobranca.vencimento)}`, `Forma: ${forma}`];
  let pagamentoHtml = "";
  if (cobranca.linkPix) {
    linhas.push(`Pagar com PIX: ${cobranca.linkPix}`);
    pagamentoHtml = `<p><a href="${escapeHtml(cobranca.linkPix)}">Pagar com PIX</a></p>`;
  } else if (cobranca.forma === "pix") {
    if (cobranca.copiaCola) {
      linhas.push(`PIX copia e cola: ${cobranca.copiaCola}`);
      pagamentoHtml += `<p>PIX copia e cola</p><pre style="font-family:monospace;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(cobranca.copiaCola)}</pre>`;
    }
    const conta = [cobranca.conta?.nome_exibicao, cobranca.conta?.banco, cobranca.conta?.numero_conta].filter(Boolean).join(" · ");
    const chaveConta = [`Chave PIX (CNPJ): ${cobranca.chave ?? "—"}`, ...(conta ? [`Conta: ${conta}`] : [])];
    linhas.push(...chaveConta);
    pagamentoHtml += chaveConta.map((linha) => `<p>${escapeHtml(linha)}</p>`).join("");
  }
  if (cobranca.linhaBoleto) {
    linhas.push(`Linha do boleto: ${cobranca.linhaBoleto}`);
    pagamentoHtml += `<p>Linha do boleto</p><pre style="font-family:monospace;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(cobranca.linhaBoleto)}</pre>`;
  }
  const rodape = "Dúvidas: financeiro.corp@fetelycorp.com.br";
  return {
    assunto: dados.assunto,
    html: abertura + `<p>${escapeHtml(saudacao)}</p><p>${escapeHtml(frase)}</p>` +
      linhas.slice(0, 3).map((linha) => `<p>${escapeHtml(linha)}</p>`).join("") + pagamentoHtml +
      `<p>PDF e XML da NF em anexo.</p><p>${escapeHtml(rodape)}</p></div>`,
    text: `${saudacao}\n\n${frase}\n\n${linhas.join("\n")}\n\nPDF e XML da NF em anexo.\n\n${rodape}`,
    template: "nf-acerto-consignado",
  };
}
