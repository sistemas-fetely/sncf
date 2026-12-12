# CLAUDE.md — Sistema Nervoso Central Fetely (SNCF)

Sistema interno de operações da Fetely (pedidos, expedição, fiscal, financeiro, produto).
React + TypeScript + Vite + Tailwind + shadcn/ui + Supabase + React Query. Produção: https://sncf.lovable.app

Responda sempre em português do Brasil, de forma sucinta. Comentários de código em PT-BR e explicam o porquê, não o quê.

## Como o trabalho flui

1. Todo trabalho nasce em branch própria a partir da `main` atualizada: `git switch main && git pull && git switch -c <frente>/<descricao-curta>`.
2. Programe, rode o portão (abaixo) e chame o agente `revisor` antes de propor merge.
3. O merge na `main` é feito pela sessão do chat, com merge commit. A `main` é sincronizada com o Lovable: o que entra nela aparece no preview do Lovable.
4. Publicar em produção NÃO acontece no push. Quem publica é a sessão do chat (conexão Lovable), depois do merge.

Regras duras da `main`:
- Nunca `push --force`, `rebase` ou `squash` de commits que já estão na `main`. Para desfazer, use `git revert`.
- Nunca commite direto na `main` sem o Flávio pedir.
- O agente do Lovable não programa mais neste repositório. Se aparecer commit do Lovable na `main` no meio do seu trabalho, pare e avise antes de fazer merge.

## Comandos

- `npm install` — dependências
- `npm run dev` — app local em http://localhost:8080
- `npm run lint:gate` — portão de qualidade (o mesmo que roda no build e bloqueia a publicação)
- `npm test` — Vitest
- `npm run build` — portão + build de produção

Antes de dizer que terminou: `npm run lint:gate` e `npm test` verdes, e revisão do agente `revisor` sem bloqueio.

## Banco e backend: o que NÃO se faz daqui

- O app local usa o MESMO banco da produção (`.env` aponta para ele). Não existe banco de teste. Gravar ou apagar pelo app local altera dado real: use só registros de teste e nunca dispare ação fiscal, de pagamento, de e-mail a cliente ou de integração (Bling, XPM, Shopify, Safra, Correios, marketplaces) para testar.
- Mudança de schema (DDL), função SQL, RLS, cron e carga de dados NÃO são feitas nesta sessão. Quem roda SQL é a sessão do chat, pela conexão, depois do OK do Flávio. Se a tarefa precisar de mudança no banco, descreva exatamente o que precisa (objeto, antes/depois) e pare.
- Não crie nem edite arquivo em `supabase/migrations/`.
- Edge functions (`supabase/functions/`): você pode editar o código, mas o push NÃO faz deploy. Liste no resumo final toda função alterada, para a sessão do chat fazer o deploy.
- `src/integrations/supabase/types.ts` é gerado. Nunca edite à mão; ele é a verdade do schema. Se o tipo que você precisa não existe, a mudança de banco ainda não foi feita.

## Arquivos que não são seus

- `AGENTS.md` (raiz, `docs/`, `supabase/functions/_shared/`): registro de decisões técnicas mantido pelo Lovable. Não edite. É grande: não leia inteiro; antes de mexer em um módulo, procure nele por palavra-chave (`grep`) as decisões daquele módulo e respeite-as.
- `.lovable/`, `.env`, `bun.lock*`, `package-lock.json` (só muda via `npm install`).
- `eslint.gate.config.js` e a catraca em `eslint.config.js`: não desligue regra, não troque severidade, não acrescente arquivo na catraca para o build passar. Corrija o código.

## Doutrinas de código (inegociáveis)

- **Fail-loud.** Nada de fire-and-forget. Toda ação com efeito no banco: `await` real, erro lançado, toast visível ao usuário e estado otimista só depois do sucesso confirmado. Nunca sucesso falso. Achou um ponto errado, varra os pontos parecidos na mesma entrega.
- **Erro cego.** Nunca `String(e)` nem `e instanceof Error ? e.message : String(e)`. Use `formatError(e)` de `@/lib/format-error`.
- **Dimensão via tabela.** Regra de negócio, lista de opções, ID de loja/CD/transportadora nunca são hardcoded nem `CASE` no código. Vêm de tabela de dimensão. Faltou a tabela: pare e avise.
- **Banco protege estado, RPC protege UX.** Regra, elegibilidade, transição de fase e cálculo moram no banco (RPC/view/trigger). O front lê e chama; não reimplementa regra no cliente.
- **Fonte única.** Duas telas que respondem a mesma pergunta leem o mesmo objeto (mesma view/RPC/seletor). Não duplique cálculo.
- **Leitura sem limite.** O banco devolve no máximo 1.000 linhas. Relação grande só se lê com filtro por chave, limite explícito ou `buscarTodos` (`@/lib/supabaseLotes`, só para exportação/diagnóstico). Tabela de tela usa `fn_lista`; KPI usa RPC que devolve o agregado.
- **Credenciais.** Segredo externo só via Vault + RPC `get_vault_secret`. Nunca `Deno.env.get` para credencial externa, nunca segredo em `VITE_*`.
- **Identificador de produto.** O código que sai para qualquer sistema externo é o `cod_cadastro`, nunca o SKU.
- **Simples primeiro.** A solução mais simples que resolve. Sem abstração para uso único, sem feature não pedida.
- **Olhar o todo.** Diante de um problema numa tela, entenda o fluxo inteiro antes de mexer; não resolva caso a caso nem mude regra existente para atender um caso só.

## Sistema Visual Fetely (barra em revisão)

Proibido:
1. Cor crua do Tailwind (`text-amber-700`, `bg-emerald-50`, qualquer `-{50..950}`), hex, `rgb()` ou `hsl()` literal. Só tokens semânticos: `success`, `warning`, `destructive`, `info`, `muted`, `primary`, `gold`.
2. Peso de fonte 600/700 (`font-semibold`, `font-bold`). Só `font-normal` e `font-medium`.
3. Página com `container`, `max-w-*` ou `p-6` próprios. Use `PageShell` (`variant`: `dados`, `leitura` ou `foco`).
4. `<h1>` escrito à mão. Use `PageTitle`.
5. `<table>` cru ou `divide-y` fingindo tabela. Use `TabelaFetely`.
6. Mais de uma ação `primary` por tela; botão em `success`, `warning` ou `info`.
7. Coluna de dinheiro sem `tabular-nums` ou alinhada à esquerda.
8. Tela sem estado vazio desenhado; botão de ícone sem `aria-label`.

Componentes canônicos: `PageShell`, `PageTitle` (`src/components/layout/`), `Button`, `Selo`, `TabelaFetely`, `EstadoVazio` (`src/components/ui/`). Comportamento visual usado em mais de uma tela vira componente; não copie JSX entre telas.

Escrita da interface: verbo primeiro no botão ("Emitir nota"), frase capitalizada ("Nova transportadora"), sem "por favor", sem "com sucesso", sem exclamação, nome do negócio e não do sistema ("Portão de pagamento", não "flag exige_portao"). Vazio é convite com verbo ("Nenhuma entrega sincronizada ainda. Sincronizar agora"); erro diz o que houve e o que fazer em uma frase.

Menos é mais: não acrescente aviso, selo ou coluna que repete o que a tela já mostra.

## Como entregar

A entrega é a branch empurrada para o GitHub. A sessão do chat lê a branch de lá, revisa, faz o banco, o merge, o deploy e a publicação. Você não faz merge na `main`.

1. Commits pequenos e com mensagem clara em PT-BR (`feat(mesa-sp): ...`, `fix(cobranca): ...`).
2. Com portão, testes e revisor verdes: `git push -u origin <branch>`.
3. O último commit da branch leva no corpo o resumo de entrega, nesta ordem:
   - O que mudou, em linguagem de negócio
   - Arquivos tocados
   - Portão e testes: resultado
   - Revisor: veredito
   - Edge functions que precisam de deploy (ou "nenhuma")
   - Mudanças de banco que o código pressupõe (ou "nenhuma")
4. Termine dizendo ao Flávio o nome da branch, para ele avisar a sessão do chat.
