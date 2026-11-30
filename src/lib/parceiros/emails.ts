import { z } from "zod";

/** Campos de contato são opcionais; preenchidos, aceitam um endereço válido. */
export function emailsParceiro(email: string, comercial: string, cobranca: string) {
  const campo = (valor: string, rotulo: string) => {
    const limpo = valor.trim();
    if (!limpo) return null;
    if (!z.string().email().safeParse(limpo).success) throw new Error(`${rotulo}: informe um e-mail válido.`);
    return limpo;
  };
  return {
    email: campo(email, "E-mail"),
    email_comercial: campo(comercial, "E-mail comercial"),
    email_cobranca: campo(cobranca, "E-mail de cobrança"),
  };
}