import { useMemo } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useCasaApp } from "@/hooks/useCasaApp";
import { useAppDaRota } from "@/hooks/useAppDaRota";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissoesDoUsuario, TELAS_PUBLICAS, temPermissaoTela } from "@/hooks/usePermissoesDoUsuario";
import { useNavegacaoPortao, resolverRegraNavegacao } from "@/hooks/useNavegacaoPortao";
import { useNavegacaoMenu, type LinhaMenu } from "@/hooks/useMenuApp";
import { useTelasVisiveis } from "@/hooks/useTelasVisiveis";
import { CASA_APPS, type CasaApp } from "./CasaApps";
import { cn } from "@/lib/utils";

/**
 * BARRA-VIA-TABELA (12/09/2026): a lista de apps do topo era o array hardcoded
 * CASA_APPS. Resultado: 4 apps que existem em sncf_navegacao com 'top' nas
 * superficies (chamados, comercial, operacao, triagem) nunca apareciam, e a
 * ordem era a do array em vez da coluna `ordem`.
 *
 * Agora a lista vem de sncf_navegacao (nivel='app', ativo, 'top' em
 * superficies, ordenada por `ordem`). CASA_APPS segue vivo apenas como
 * complemento do que a tabela nao tem: rota de fallback quando `rota` e nula,
 * slugPrefix (permissao granular) e os routeMatchers do item ativo.
 */
export function CasaTopNav({ className }: { className?: string }) {
  const activeApp = useCasaApp();
  const appDaRota = useAppDaRota();
  const { pathname } = useLocation();
  const { roles } = useAuth();
  const isSuperAdmin = (roles ?? []).includes("super_admin");
  const { data: permitidas } = usePermissoesDoUsuario();
  const { data: linhas } = useNavegacaoMenu();
  const { data: nav } = useNavegacaoPortao();

  /** tela_slugs de apps exclusivos: o atalho de super_admin nao vale para eles. */
  const slugsExclusivos = useMemo(() => {
    const set = new Set<string>();
    for (const r of nav ?? []) if (r.exclusivo_slug) set.add(r.exclusivo_slug);
    return set;
  }, [nav]);

  /** chave da tabela -> entrada legada de CASA_APPS (fallback de rota/matchers) */
  const legadoPorChave = useMemo(() => {
    const map = new Map<string, CasaApp>();
    for (const app of CASA_APPS) {
      for (const chave of app.appChaves ?? [app.id]) map.set(chave, app);
    }
    return map;
  }, []);

  const appsTop = useMemo(() => {
    const apps = (linhas ?? []).filter(
      (l) => l.nivel === "app" && (l.superficies ?? []).includes("top")
    );
    return apps.sort((a, b) => a.ordem - b.ordem || a.label.localeCompare(b.label));
  }, [linhas]);

  /** rotas de sidebar de cada app do topo, na ordem grupo -> item */
  const rotasPorApp = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!linhas) return map;

    for (const app of appsTop) {
      const candidatos: { rota: string; ordemGrupo: number; ordemItem: number }[] = [];
      for (const linha of linhas) {
        if (linha.app_chave !== app.chave) continue;
        if (linha.nivel !== "item") continue;
        if (!linha.rota) continue;
        if (!(linha.superficies ?? []).includes("sidebar")) continue;

        const grupo = linhas.find(
          (l: LinhaMenu) => l.nivel === "grupo" && l.chave === linha.pai_chave
        );
        candidatos.push({
          rota: linha.rota,
          ordemGrupo: grupo?.ordem ?? 0,
          ordemItem: linha.ordem,
        });
      }
      candidatos.sort((a, b) => a.ordemGrupo - b.ordemGrupo || a.ordemItem - b.ordemItem);
      map.set(app.chave, candidatos.map((c) => c.rota));
    }
    return map;
  }, [linhas, appsTop]);

  const todasRotasCandidatas = useMemo(() => {
    const rotas = new Set<string>();
    for (const app of appsTop) {
      if (app.rota) rotas.add(app.rota);
      for (const r of rotasPorApp.get(app.chave) ?? []) rotas.add(r);
      const fallback = legadoPorChave.get(app.chave)?.defaultRoute;
      if (fallback) rotas.add(fallback);
    }
    return Array.from(rotas);
  }, [appsTop, rotasPorApp, legadoPorChave]);

  const visiveisRotas = useTelasVisiveis(todasRotasCandidatas);

  const visibleApps = useMemo(
    () =>
      appsTop.filter((app) => {
        const exclusivo =
          (app.tela_slug && slugsExclusivos.has(app.tela_slug) ? app.tela_slug : null) ??
          (app.rota ? resolverRegraNavegacao(app.rota, nav)?.exclusivo_slug ?? null : null);
        // App exclusivo: so com concessao real, sem atalho de super_admin.
        if (exclusivo) return temPermissaoTela(exclusivo, permitidas);
        if (isSuperAdmin) return true;
        if (app.apenas_super_admin) return false;
        // App sem tela_slug (ou que so passaria pelo slugPrefix) aparece apenas
        // se ao menos 1 rota de sidebar dele estiver visivel.
        const temRotaVisivel = (rotasPorApp.get(app.chave) ?? []).some((r) =>
          visiveisRotas.has(r)
        );
        if (!app.tela_slug) return temRotaVisivel;
        if (TELAS_PUBLICAS.has(app.tela_slug)) return true;
        if (permitidas?.has(app.tela_slug)) return true;
        // Acesso granular preservado (ex: tela.fin_* libera Financas).
        const prefixo = legadoPorChave.get(app.chave)?.slugPrefix;
        if (prefixo && permitidas) {
          for (const s of permitidas) {
            if (s.startsWith(prefixo)) return temRotaVisivel;
          }
        }
        return temRotaVisivel;
      }),
    [appsTop, isSuperAdmin, permitidas, legadoPorChave, slugsExclusivos, nav, rotasPorApp, visiveisRotas]
  );

  const destinoDoApp = (app: LinhaMenu): string => {
    // `rota` na tabela manda.
    if (app.rota) return app.rota;

    const candidatas = rotasPorApp.get(app.chave) ?? [];
    const fallback = legadoPorChave.get(app.chave)?.defaultRoute;

    // Comportamento antigo preservado: a aba abre no defaultRoute do app
    // quando ele esta visivel (ou quando nao faz parte das candidatas).
    if (fallback) {
      if (!candidatas.includes(fallback)) return fallback;
      if (visiveisRotas.has(fallback)) return fallback;
    }
    for (const rota of candidatas) {
      if (visiveisRotas.has(rota)) return rota;
    }
    return fallback ?? candidatas[0] ?? "/";
  };

  const estaAtivo = (app: LinhaMenu): boolean => {
    // APP-DONO-DA-ROTA (28/10/2026): a tabela decide qual aba acende. Se
    // sncf_navegacao diz quem é o dono da rota atual e esse app está no topo,
    // só ele acende — sem isso o prefixo legado de /administrativo acendia
    // Finanças junto com Controladoria (bug em /administrativo/motor-classificacao).
    if (appDaRota && appsTop.some((a) => a.chave === appDaRota.appChave)) {
      return app.chave === appDaRota.appChave;
    }
    // Sem dono na tabela: comportamento legado (routeMatchers / prefixos).
    const legado = legadoPorChave.get(app.chave);
    if (legado) return activeApp.id === legado.id;
    // Apps que so existem na tabela: casa pelo prefixo da propria rota ou das
    // rotas de sidebar do app.
    const prefixos = [app.rota, ...(rotasPorApp.get(app.chave) ?? [])].filter(
      Boolean
    ) as string[];
    return prefixos.some(
      (p) => p !== "/" && (pathname === p || pathname.startsWith(p + "/"))
    );
  };

  return (
    <nav className={cn("flex items-center gap-0 2xl:gap-2", className)} aria-label="Apps da Casa Fetély">
      {visibleApps.map((app) => {
        const isActive = estaAtivo(app);
        return (
          <NavLink
            key={app.chave}
            to={destinoDoApp(app)}
            end={app.chave === "casa"}
            className={cn(
              "px-2 2xl:px-4 py-2.5 text-[12px] xl:text-[13px] uppercase tracking-[1px] 2xl:tracking-[2px] whitespace-nowrap transition-colors relative",
              "hover:text-foreground",
              isActive
                ? "text-gold font-medium"
                : "text-muted-foreground"
            )}
          >
            {app.label}
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute -bottom-[12px] left-2 right-2 2xl:left-4 2xl:right-4 h-[1.5px] bg-gold"
              />
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
