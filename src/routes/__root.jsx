import { useEffect, useState } from "react";
import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { Moon, Sun } from "lucide-react";
import appCss from "../styles/app.css?url";
import { StoreNavigationProvider } from "../lib/store-navigation";
import { authClient, getAccessToken } from "../lib/auth-client";
import { getMyAccessContext } from "../lib/commerce";
import { getWorkspaceRedirect } from "../lib/workspace-access";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Lama Market — Votre marché en ligne" },
      {
        name: "description",
        content: "Découvrez les produits disponibles chez Lama Market, à Cap-Haïtien.",
      },
      { name: "theme-color", content: "#176b45" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Lama Market" },
      { property: "og:title", content: "Lama Market — Qualité, variété au meilleur prix" },
      { property: "og:description", content: "Découvrez les produits disponibles chez Lama Market, à Cap-Haïtien." },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: "/images/lama-market-logo.svg" },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  const location = useLocation();
  const navigate = useNavigate();
  const [accessCheck, setAccessCheck] = useState({ pathname: "", status: "checking" });
  const [retryAccessCheck, setRetryAccessCheck] = useState(0);

  useEffect(() => {
    let active = true;
    const pathname = location.pathname;

    if (pathname === "/auth") {
      setAccessCheck({ pathname, status: "allowed" });
      return () => { active = false; };
    }

    if (!authClient) {
      setAccessCheck({ pathname, status: "allowed" });
      return () => { active = false; };
    }

    setAccessCheck({ pathname, status: "checking" });
    (async () => {
      try {
        const session = await authClient.getSession();
        if (session?.error) throw new Error(session.error.message || "Vérification de session impossible.");
        if (!session?.data?.user) {
          if (active) setAccessCheck({ pathname, status: "allowed" });
          return;
        }

        const token = await getAccessToken();
        const access = await getMyAccessContext({ data: { token } });
        const redirectTo = getWorkspaceRedirect(pathname, access);
        if (redirectTo) {
          await navigate({ to: redirectTo, replace: true });
          return;
        }
        if (active) setAccessCheck({ pathname, status: "allowed" });
      } catch (error) {
        const reason = String(error?.message || "");
        if (error?.status === 401 || /session.*révoquée|accès.*équipe est bloqué|connexion n'est plus active|session expirée/i.test(reason)) {
          try { await authClient.signOut(); } catch { /* Continue to the public page. */ }
          if (!active) return;
          if (pathname !== "/") {
            await navigate({ to: "/", replace: true });
          } else {
            setAccessCheck({ pathname, status: "allowed" });
          }
          return;
        }
        if (active) setAccessCheck({ pathname, status: "error" });
      }
    })();

    return () => { active = false; };
  }, [location.pathname, navigate, retryAccessCheck]);

  const routeAllowed = location.pathname === "/auth" ||
    (accessCheck.pathname === location.pathname && accessCheck.status === "allowed");

  return (
    <html lang="fr" data-theme="light">
      <head>
        <HeadContent />
      </head>
      <body>
        <StoreNavigationProvider>
          {routeAllowed ? <Outlet /> : (
            <main className="account-page">
              <section className="account-card" aria-live="polite">
                <div className="account-brand">Lama <strong>Market</strong></div>
                {accessCheck.pathname === location.pathname && accessCheck.status === "error" ? (
                  <>
                    <h1>Vérification de l’accès indisponible</h1>
                    <p>Par sécurité, aucune page de travail ou de vente n’est affichée tant que vos autorisations ne peuvent pas être vérifiées.</p>
                    <button className="account-submit" type="button" onClick={() => setRetryAccessCheck(value => value + 1)}>Réessayer</button>
                  </>
                ) : (
                  <>
                    <h1>Ouverture de votre espace</h1>
                    <p>Vérification des autorisations et de votre espace de travail…</p>
                  </>
                )}
              </section>
            </main>
          )}
        </StoreNavigationProvider>
        <div className="global-floating-actions">
          <GlobalThemeToggle />
        </div>
        <Scripts />
      </body>
    </html>
  );
}

function GlobalThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("lama-market-theme");
      const preferred = saved === "dark";
      setDark(Boolean(preferred));
      document.documentElement.dataset.theme = preferred ? "dark" : "light";
    } catch {
      document.documentElement.dataset.theme = "light";
    }
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      window.localStorage.setItem("lama-market-theme", next ? "dark" : "light");
    } catch {
      // Keep the current visual mode when browser storage is unavailable.
    }
  }

  return (
    <button
      type="button"
      className="global-theme-toggle"
      onClick={toggleTheme}
      aria-label={dark ? "Activer le mode clair" : "Activer le mode sombre"}
      title={dark ? "Mode clair" : "Mode sombre"}
      aria-pressed={dark}
    >
      {dark ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
      <span>{dark ? "Mode clair" : "Mode sombre"}</span>
    </button>
  );
}
