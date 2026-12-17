import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Megaphone } from "lucide-react";
import { getStorefrontSettings } from "../lib/commerce";

export const Route = createFileRoute("/annonce")({
  component: AnnouncementPage,
});

function AnnouncementPage() {
  const [announcement, setAnnouncement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let current = true;
    getStorefrontSettings()
      .then((settings) => {
        if (current) setAnnouncement(settings.announcement || null);
      })
      .catch(() => {
        if (current) setUnavailable(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, []);

  return (
    <main className="announcement-detail-page">
      <div className="announcement-detail-top">
        <Link to="/" className="announcement-back-link">
          <ArrowLeft size={16} aria-hidden="true" />
          Retour à la boutique
        </Link>
        <Link to="/" className="announcement-detail-brand" aria-label="Lama Market, accueil">
          <img src="/images/lama-market-logo.svg" alt="" aria-hidden="true" />
          <span>Lama <strong>Market</strong></span>
        </Link>
      </div>

      <article className="announcement-detail-card">
        <span className="section-kicker">INFORMATION DE LA BOUTIQUE</span>
        <h1>Annonce Lama Market</h1>
        {loading ? (
          <p className="announcement-detail-message" role="status">Chargement de l’annonce…</p>
        ) : announcement?.isActive && announcement.text && announcement.flyerUrl ? (
          <>
            <img
              className="announcement-detail-flyer"
              src={announcement.flyerUrl}
              alt="Flyer publié par Lama Market"
            />
            <p className="announcement-detail-text">{announcement.text}</p>
          </>
        ) : (
          <div className="announcement-detail-empty">
            <Megaphone size={30} aria-hidden="true" />
            <strong>{unavailable ? "Annonce momentanément indisponible." : "Aucune annonce active pour le moment."}</strong>
            <p>Revenez à l’accueil pour consulter les informations de la boutique.</p>
          </div>
        )}
        <Link to="/" className="primary-button announcement-detail-return">
          Revenir à l’accueil
        </Link>
      </article>
    </main>
  );
}
