import { Trash2 } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CodProduto } from "@/components/produto/CodProduto";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

type Itens = { itens: { sku: string; nome?: string; quantidade: number }[] };

/** Lista única ("carrinho") da Nova transferência: lê e edita os itens do formulário. */
export function ItensTransferenciaLista({ form, fields, remove, onLimpar }: {
  form: object; fields: { id: string }[]; remove: (i: number) => void; onLimpar: () => void;
}) {
  const f = form as unknown as UseFormReturn<Itens>;
  const erros = f.formState.errors.itens;
  return <div className="space-y-2 rounded-md border p-3">
    <div className="flex items-center justify-between gap-2">
      <p className="text-sm font-medium">Itens da transferência</p>
      {fields.length > 0 && <AlertDialog>
        <AlertDialogTrigger asChild><Button type="button" variant="ghost" size="sm">Limpar tudo</Button></AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Limpar todos os itens?</AlertDialogTitle>
            <AlertDialogDescription>Os {fields.length} itens saem da transferência.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><AlertDialogAction onClick={onLimpar}>Limpar tudo</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}
    </div>
    {fields.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum item ainda.</p> :
      <div className="max-h-80 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="p-1">Código</th><th className="p-1">Produto</th><th className="p-1 text-right">Qtd</th><th /></tr></thead>
        <tbody>{fields.map((field, i) => {
          const sku = f.watch(`itens.${i}.sku`);
          const erro = erros?.[i]?.quantidade?.message ?? erros?.[i]?.sku?.message;
          return <tr key={field.id} className="border-t">
            <td className="p-1">{sku ? <CodProduto chave={sku} variant="compacto" /> : "—"}</td>
            <td className="p-1">{f.watch(`itens.${i}.nome`) || sku}{erro && <p className="text-xs text-destructive">{erro}</p>}</td>
            <td className="p-1 text-right"><Input type="number" min={1} className="h-8 w-24 ml-auto text-right" aria-label={`Quantidade de ${sku}`} {...f.register(`itens.${i}.quantidade`)} /></td>
            <td className="p-1 text-right"><Button type="button" variant="ghost" size="icon" aria-label={`Remover ${sku}`} onClick={() => remove(i)}><Trash2 className="h-4 w-4" /></Button></td>
          </tr>;
        })}</tbody></table></div>}
    {erros?.message && <p className="text-xs text-destructive">{erros.message}</p>}
  </div>;
}
