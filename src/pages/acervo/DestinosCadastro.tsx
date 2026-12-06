import { useAbaUrl } from "@/hooks/useAbaUrl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageShell } from "@/components/layout/PageShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { ProdutoAbas } from "@/components/produto/ProdutoAbas";
import { XpmCadastroFila } from "@/components/acervo/XpmCadastroFila";
import { ShopifyCadastroPainel } from "@/components/acervo/ShopifyCadastroPainel";
import { ShopifyAgrupamentos } from "@/components/acervo/ShopifyAgrupamentos";
import { ProdutosSemAnuncioMl } from "@/components/acervo/ProdutosSemAnuncioMl";
import { AnunciarShopee } from "@/components/acervo/AnunciarShopee";
import { BlingCardPainel } from "@/components/acervo/BlingCardPainel";
import { BlocoSincronizacao, ROTINAS_CADASTRO_SHOPIFY } from "@/components/acervo/PainelSyncEstoque";

export default function DestinosCadastro() {
  const [aba, setAba] = useAbaUrl("bling");
  const [shopifySecao, setShopifySecao] = useAbaUrl("cadastro", undefined, "shopify_secao");

  return (
    <PageShell>
      <PageHeader
        titulo="Destinos de Cadastro"
        estado="Cadastra o que falta em cada sistema (Bling, XPM, Shopify, Mercado Livre e Shopee). Divergências do que já está cadastrado ficam na Conciliação."
      />

      <ProdutoAbas />

      <Tabs value={aba} onValueChange={setAba}>
        <TabsList>
          <TabsTrigger value="bling">Bling</TabsTrigger>
          <TabsTrigger value="xpm">XPM</TabsTrigger>
          <TabsTrigger value="shopify">Shopify</TabsTrigger>
          <TabsTrigger value="ml">Mercado Livre</TabsTrigger>
          <TabsTrigger value="shopee">Shopee</TabsTrigger>
        </TabsList>

        <TabsContent value="bling" className="mt-4 space-y-6">
          <BlingCardPainel />
        </TabsContent>

        <TabsContent value="xpm" className="mt-4">
          <XpmCadastroFila />
        </TabsContent>

        <TabsContent value="shopify" className="mt-4 space-y-4">
          <Tabs value={shopifySecao} onValueChange={setShopifySecao}>
            <TabsList className="h-auto flex-wrap">
              <TabsTrigger value="cadastro">Fila de cadastro</TabsTrigger>
              <TabsTrigger value="agrupamentos">Agrupamentos (variações)</TabsTrigger>
            </TabsList>
            <TabsContent value="cadastro" forceMount className="space-y-4 data-[state=inactive]:hidden">
              <BlocoSincronizacao rotinas={ROTINAS_CADASTRO_SHOPIFY} />
              <ShopifyCadastroPainel />
            </TabsContent>
            <TabsContent value="agrupamentos"><ShopifyAgrupamentos /></TabsContent>
          </Tabs>
        </TabsContent>

        <TabsContent value="ml" className="mt-4">
          <ProdutosSemAnuncioMl />
        </TabsContent>

        <TabsContent value="shopee" className="mt-4">
          <AnunciarShopee />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
