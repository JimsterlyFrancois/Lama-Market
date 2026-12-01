import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { authClient, getAccessToken } from "../../lib/auth-client";
import { getMyProfile } from "../../lib/commerce";

const avatarClass =
  "account-avatar-link grid h-9 w-9 flex-none place-items-center overflow-hidden rounded-full border-2 border-primary/20 bg-card p-0 text-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

export default function AccountMenu() {
  const [user, setUser] = useState(null);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function loadProfileShortcut() {
      try {
        if (!authClient) return;

        const session = await authClient.getSession();
        const current = session?.data?.user;

        if (!active) return;

        if (!current?.emailVerified) {
          setUser(null);
          setAvatarUrl("");
          return;
        }

        setUser(current);
        setAvatarUrl(current.image || "");

        try {
          const token = await getAccessToken();
          const result = await getMyProfile({ data: { token } });
          if (!active) return;
          setAvatarUrl(result?.profile?.image || result?.user?.image || current.image || "");
        } catch {
          // The authenticated Neon user image remains a safe fallback.
        }
      } catch {
        if (active) {
          setUser(null);
          setAvatarUrl("");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadProfileShortcut();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <span className={avatarClass}
        style={{ width: 36, height: 36, minWidth: 36, minHeight: 36 }} aria-label="Chargement du profil" aria-busy="true">
        <UserRound className="h-5 w-5 opacity-45" strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }

  if (!user) {
    return (
      <Link
        to="/auth"
        aria-label="Se connecter ou créer un compte"
        title="Connexion / Inscription"
        className={avatarClass}
        style={{ width: 36, height: 36, minWidth: 36, minHeight: 36 }}
      >
        <UserRound className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
      </Link>
    );
  }

  return (
    <Link
      to="/compte"
      aria-label="Ouvrir mon profil"
      title="Mon profil"
      className={avatarClass}
        style={{ width: 36, height: 36, minWidth: 36, minHeight: 36 }}
    >
      {avatarUrl ? (
        <img
          className="account-menu-avatar"
          src={avatarUrl}
          alt="Photo de profil"
          onError={() => setAvatarUrl("")}
        />
      ) : (
        <UserRound className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
      )}
    </Link>
  );
}
