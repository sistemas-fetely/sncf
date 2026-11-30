import { useEstadoTela } from "@/lib/navegacao";
import { AbaPermitida, ConteudoAba } from "@/components/AbaGate";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Percent } from "lucide-react";
import { AbaApurar } from "./AbaApurar";
import { AbaApuradas } from "./AbaApuradas";
import { AbaExtrato } from "./AbaExtrato";
import { AbaContestacoes } from "./AbaContestacoes";
import { AbaRegras } from "./AbaRegras";
import { AbaFila } from "./AbaFila";

export default function ComissoesIndex() {
  const [estado, setEstado] = useEstadoTela({ aba: "fila" });
  const aba = ["fila", "apurar", "apuradas", "contestacoes", "extrato", "regras"].includes(estado.aba) ? estado.aba : "fila";

  return (
    <PageShell>
      <PageHeader
        breadcrumb={[{ label: "Comercial" }, { label: "Comissões" }]}
        titulo="Comissões de Representante"
        icone={Percent}
        estado="A comissão nasce na nota fiscal, sobre o valor da NF menos frete, e só é liberada quando o cliente paga."
      />

      <Tabs value={aba} onValueChange={aba => setEstado({ aba })}>
        <TabsList className="h-auto flex-wrap justify-start gap-1">
          <AbaPermitida slug="tela.comissoes"><TabsTrigger value="fila">Fila</TabsTrigger></AbaPermitida>
          <TabsTrigger value="apurar">A apurar</TabsTrigger>
          <TabsTrigger value="apuradas">Apuradas</TabsTrigger>
          <TabsTrigger value="contestacoes">Contestações</TabsTrigger>
          <TabsTrigger value="extrato">Extrato mensal</TabsTrigger>
          <TabsTrigger value="regras">Regras</TabsTrigger>
        </TabsList>

        <TabsContent value="fila" className="mt-4"><ConteudoAba slug="tela.comissoes"><AbaFila /></ConteudoAba></TabsContent>
        <TabsContent value="apurar" className="mt-4">
          <AbaApurar />
        </TabsContent>
        <TabsContent value="apuradas" className="mt-4">
          <AbaApuradas />
        </TabsContent>
        <TabsContent value="contestacoes" className="mt-4">
          <AbaContestacoes />
        </TabsContent>
        <TabsContent value="extrato" className="mt-4">
          <AbaExtrato />
        </TabsContent>
        <TabsContent value="regras" className="mt-4">
          <AbaRegras />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
