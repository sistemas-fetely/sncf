import { useState } from "react";
import { ArrowLeftRight, CheckCircle2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { campoVD, type CampoEdicaoVD, type PermissoesEdicaoVD } from "@/lib/pedidos/janelaEdicaoVD";
import type { LinhaVD } from "@/components/venda-direta/AcoesVendaDireta";
import { TrocarCdVDDialog } from "./TrocarCdVDDialog";
import { TrocarMeioPagamentoDialog } from "./TrocarMeioPagamento";
import type { PedidoTrocaCdVD } from "./trocarCdVD";

const ORDEM: CampoEdicaoVD[] = ["itens", "cliente", "entrega", "cd", "meio_pagamento", "observacoes"];
const SITUACAO: Record<string, string> = { aguardando: "Aguardando pagamento", pago: "Pago", sem_cobranca: "Sem cobrança" };

/** VD-EDITAR-ATE-SEPARACAO: o que pode mudar neste pedido, bloco a bloco, com o motivo vindo do banco. */
export function BlocosEdicaoVD({ janela, pedidoCd, linhaMeio }: {
  janela: PermissoesEdicaoVD; pedidoCd: PedidoTrocaCdVD; linhaMeio: LinhaVD;
}) {
  const [trocarCd, setTrocarCd] = useState(false);
  const [trocarMeio, setTrocarMeio] = useState<LinhaVD | null>(null);
  const cd = campoVD(janela, "cd");
  const meio = campoVD(janela, "meio_pagamento");
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">O que pode mudar · {SITUACAO[janela.situacao_pagamento] ?? janela.situacao_pagamento}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
          {ORDEM.map((k) => {
            const c = janela.campos[k];
            if (!c) return null;
            const st = campoVD(janela, k);
            return (
              <li key={k} className="flex items-start gap-2">
                {st.pode ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                <span>
                  <span className="font-medium">{c.rotulo}</span>
                  {st.pode && c.regra_valor === "total_igual" && <span className="text-muted-foreground"> · sem mudar o total</span>}
                  {st.pode && c.regra_valor === "xpm_apos_pago" && <span className="text-muted-foreground"> · XPM SC só depois do pagamento</span>}
                  {!st.pode && st.motivo && <span className="text-muted-foreground"> · {st.motivo}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap gap-2">
          {cd.pode && (
            <Button type="button" size="sm" variant="outline" onClick={() => setTrocarCd(true)}>
              <ArrowLeftRight className="mr-1 h-3.5 w-3.5" />Trocar CD
            </Button>
          )}
          {meio.pode && (
            <Button type="button" size="sm" variant="outline" onClick={() => setTrocarMeio(linhaMeio)}>
              <ArrowLeftRight className="mr-1 h-3.5 w-3.5" />Trocar meio de pagamento
            </Button>
          )}
        </div>
      </CardContent>
      {trocarCd && <TrocarCdVDDialog pedido={pedidoCd} onClose={() => setTrocarCd(false)} />}
      <TrocarMeioPagamentoDialog linha={trocarMeio} onClose={() => setTrocarMeio(null)} />
    </Card>
  );
}
