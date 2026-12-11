# Correções selecionadas — 11/12/2026 UTC

## Resultado confirmado

Seleção atual: 357 achados. Três corrigidos; 354 ainda ativos. Nenhum achado fora da seleção foi corrigido ou ignorado; nenhuma linha operacional alterada e nenhuma publicação.

- 0305: duas cópias técnicas de cancelamento com proteção de linhas e sem privilégios de PUBLIC, anon ou authenticated; manutenção service_role preservada. Busca no código encontrou apenas tipos gerados; consulta de dependências encontrou zero views e zero funções que as referenciam.
- 0306: upload de imagem de reporte exige caminho reportes/<autor>/... e owner igual à sessão. Políticas administrativas de leitura e atualização existentes preservadas.
- Testes permanentes em supabase/tests/backups_cancelamento_seguranca.sql e reporte_imagem_seguranca.sql. Executados no banco sem criar documentos, arquivos ou reportes. Predicado real permite pasta/autor corretos e recusa pasta de outro autor, autoria divergente, prefixo inválido e outro bucket.
- Navegador autenticado na prévia e contexto sem sessão: consultas à API das duas cópias recusadas com 42501. O upload completo do botão Reportar não foi executado; foi verificado seu predicado implantado.
- Novo scan: 439 achados no total; os três corrigidos não aparecem mais. Restam 354 selecionados e 85 fora da seleção. manage_security_finding confirmou que os três já estavam resolvidos pelo scan.

## Regra e consumidores conferidos

Cópias de manutenção não pertencem à API operacional. Imagens de reporte devem ser criadas pelo autor na sua própria pasta, sem impedir a revisão administrativa.

Caminhos lidos: ReportarErroBotao, useReportes, MeusDados, useAuditoria e useAcaoAchado; funções vivas fn_auditoria_rodar, fn_auditoria_regra_testar, processar_exclusao_dados_usuario e fn_fila_vencimento; políticas vivas de auditoria_regra, classificacao_dados, tarefas_filas e storage.objects do bucket sistema-reportes. Auditoria usa guardas de super_admin/auditor; exclusão usa titular/super_admin e valores parametrizados; vencimento usa identificadores escapados e configuração administrada. Esses quatro achados continuam ativos, não foram ignorados nem declarados corrigidos.

Pesquisa adicional leu consumidores de ativos TI, anexos de compras, ícones de projeto, fotos de catálogo e processamento NF. São arquivos compartilhados por equipes; igualdade com o uploader não é autorização de negócio. As duas políticas PIX selecionadas não foram alteradas, conforme decisão registrada de revisar esse tema separadamente.

## Trabalho que aguarda decisão

354 achados ativos: 333 em tabelas (332 tabelas), 17 de arquivos e quatro de funções. Revisão dos consumidores de tabelas foi representativa, não individual de todos os achados. Nenhum mapa de área novo foi ativado e nenhum acesso foi fechado genericamente para super_admin.

Para continuar, o Flávio precisa revisar acesso por área e por documento/sujeito. O catálogo de propostas não é aprovação e uma linha de mapa vivo altera imediatamente o acesso; não basta trocar true por um helper que, sem mapa, continue aberto. Não restringir arquivos coletivos ao criador nem retirar EXECUTE de funções usadas por Auditoria, Meus Dados e filas sem validar seus caminhos.

O manifesto contém apenas a seleção atual e o estado verificado de cada achado; itens ativos não representam correções aprovadas nem revisão individual concluída.
