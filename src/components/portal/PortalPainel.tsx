import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtBRL, fmtPct } from "@/lib/portal/api";
import { rotuloFaixaDesconto, rotuloTaxaFixa } from "@/lib/comissao/regua";
import { PortalCartilha } from "./PortalCartilha";
import { PortalComissoes } from "./PortalComissoes";
import { PortalMeusExtratos } from "./PortalMeusExtratos";
import { PortalSimulador } from "./PortalSimulador";

interface Props {
  sessao: string;
  painel: any;
  /** Quando a sessão foi aberta por um link de extrato, abre direto no envio da nota desse mês. */
  extratoId?: string | null;
  onRecarregar: () => void;
  onSair: () => void;
}

export function PortalPainel({ sessao, painel, extratoId, onRecarregar, onSair }: Props) {
  const resumo = painel?.resumo ?? {};
  const cartilha = painel?.cartilha ?? null;
  const regras = painel?.regras ?? {};

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted-foreground">
            Portal do Representante · Fetély
          </p>
          <h1 className="text-xl font-medium tracking-tight">
            {painel?.representante ?? "Representante"}
          </h1>
        </div>
        <Button variant="outline" size="sm" onClick={onSair}>
          Sair
        </Button>
      </header>

      {cartilha && !cartilha.aceita_em && (
        <PortalCartilha sessao={sessao} cartilha={cartilha} onAceito={onRecarregar} />
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Sua comissão</CardTitle>
          <CardDescription>
            Sua comissão é liberada conforme o cliente paga cada parcela.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-success/60 bg-success/10 p-3">
            <p className="text-xs font-medium text-success">Liberado — já pode ser pago</p>
            <p className="text-2xl font-medium">{fmtBRL(resumo.liberado_total)}</p>
          </div>
          <div className="rounded-md border border-warning/60 bg-warning/10 p-3">
            <p className="text-xs font-medium text-warning">
              Pendente — depende do cliente pagar
            </p>
            <p className="text-2xl font-medium">{fmtBRL(resumo.pendente_total)}</p>
          </div>
          <div className="rounded-md border border-border/60 p-3">
            <p className="text-xs text-muted-foreground">Apurado no total</p>
            <p className="text-2xl font-medium">{fmtBRL(resumo.apurado_total)}</p>
          </div>
        </CardContent>
      </Card>

      <PortalComissoes
        sessao={sessao}
        comissoes={Array.isArray(painel?.comissoes) ? painel.comissoes : []}
        onMudou={onRecarregar}
      />

      <PortalSimulador sessao={sessao} />

      <PortalMeusExtratos sessao={sessao} extratoDestacado={extratoId} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Como sua comissão é calculada</CardTitle>
          {regras.base && <CardDescription>{regras.base}</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Percentual por linha
            </p>
            {(Array.isArray(regras.por_linha) ? regras.por_linha : []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem percentuais publicados.</p>
            ) : (
              (regras.por_linha as any[]).map((l: any, i: number) => (
                <div key={i} className="flex items-baseline justify-between text-sm">
                  <span>{l.linha}</span>
                  <span className="font-medium">{fmtPct(l.pct)}</span>
                </div>
              ))
            )}
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Régua de desconto
            </p>
            {(Array.isArray(regras.regua) ? regras.regua : []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem régua publicada.</p>
            ) : (
              (regras.regua as any[]).map((d: any, i: number) => (
                <div key={i} className="flex items-baseline justify-between text-sm">
                  <span>
                    Desconto de {rotuloFaixaDesconto(d.de, d.ate)}
                  </span>
                  <span className="font-medium">{rotuloTaxaFixa(d.taxa_fixa_pct) ?? `−${d.ajuste_pp} p.p.`}</span>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <p className="pb-8 text-center text-xs text-muted-foreground">
        Fetély · gesto não se delega.
      </p>
    </div>
  );
}
