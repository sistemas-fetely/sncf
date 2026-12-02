import type { DadosImpressao } from "./tipos";

const texto = (v: string | null | undefined) => v?.trim() || "—";

export function formatarCepEntrega(v: string | null): string {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : texto(v);
}

export function telefoneEntrega(v: string | null) {
  let digitos = (v ?? "").replace(/\D/g, "");
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) digitos = digitos.slice(2);
  const valido = digitos.length === 10 || digitos.length === 11;
  const formatado = valido
    ? `(${digitos.slice(0, 2)}) ${digitos.slice(2, -4)}-${digitos.slice(-4)}`
    : texto(v);
  return { formatado, tel: valido ? `tel:+55${digitos}` : null, whatsapp: valido ? `https://wa.me/55${digitos}` : null };
}

export function dadosEntregaDespacho(d: DadosImpressao) {
  const e = d.destinatario;
  const telefone = telefoneEntrega(e.telefone);
  const endereco = `${texto(e.logradouro)}, ${texto(e.numero)}${e.complemento?.trim() ? ` - ${e.complemento.trim()}` : ""}`;
  const cidadeUf = `${texto(e.cidade)}/${texto(e.uf)}`;
  const cep = formatarCepEntrega(e.cep);
  const medidas = `${d.volumes ?? "—"} vol. · ${d.peso_kg ?? "—"} kg`;
  return {
    linhas: [
      { rotulo: "Destinatário", valor: texto(e.nome) },
      { rotulo: "Endereço", valor: endereco },
      { rotulo: "Bairro", valor: texto(e.bairro) },
      { rotulo: "Cidade/UF", valor: cidadeUf },
      { rotulo: "CEP", valor: cep },
      { rotulo: "Telefone", valor: telefone.formatado },
      { rotulo: "Volumes e peso", valor: medidas },
    ],
    telefone,
    incompleto: !e.logradouro?.trim() || !e.numero?.trim() || !e.telefone?.trim(),
    tudo: [texto(e.nome), endereco, `${texto(e.bairro)} - ${cidadeUf}`, `CEP ${cep}`, `Tel: ${telefone.formatado}`, `Pedido ${texto(d.pedido)} · ${medidas}`].join("\n"),
  };
}