import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { authClient } from "../../lib/auth-client";

const accountLinkClass =
  "grid h-10 w-10 flex-none place-items-center rounded-full text-foreground/70 transition-colors hover:bg-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

export default function AccountMenu() {
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function checkSession() {
      try {
        const session = authClient ? await authClient.getSession() : null;
        if (active) {
          setAuthenticated(Boolean(session?.data?.user?.emailVerified));
        }
      } catch {
        if (active) setAuthenticated(false);
      } finally {
        if (active) setLoading(false);
      }
    }

    void checkSession();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <span className={accountLinkClass} aria-label="Vérification du compte" aria-busy="true">
        <UserRound className="h-5 w-5 opacity-45" strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }

  return (
    <Link
      to={authenticated ? "/compte" : "/auth"}
      aria-label={authenticated ? "Ouvrir mon compte" : "Se connecter ou créer un compte"}
      title={authenticated ? "Mon compte" : "Connexion / Inscription"}
      className={accountLinkClass}
    >
      <UserRound className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
    </Link>
  );
}
