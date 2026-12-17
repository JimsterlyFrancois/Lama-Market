import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Megaphone } from "lucide-react";
import { getStorefrontSettings } from "../lib/commerce";

export const Route = createFileRoute("/annonce")({
  validateSearch: (search) => ({
    id: typeof search.id === "string" && search.id.length <= 120 ? search.id : undefined,
  }),
  component: AnnouncementPage,
});

function AnnouncementPage() {
  const { id: selectedAnnouncementId } = Route.useSearch();
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let current = true;
    getStorefrontSettings()
      .then((settings) => {
        const saved = Array.isArray(settings.announcements)
          ? settings.announcements
          : settings.announcement ? [settings.announcement] : [];
        if (current) setAnnouncements(saved.filter((item) => item?.isActive && item?.text && item?.flyerUrl));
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

  const selectedAnnouncement = announcements.find((item) => item.id === selectedAnnouncementId);
  const displayedAnnouncements = selectedAnnouncement
    ? [selectedAnnouncement, ...announcements.filter((item) => item.id !== selectedAnnouncement.id)]
    : announcements;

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
        <h1>{selectedAnnouncement ? "Annonce sélectionnée" : "Annonces de Lama Market"}</h1>
        {loading ? (
          <p className="announcement-detail-message" role="status">Chargement de l’annonce…</p>
        ) : displayedAnnouncements.length > 0 ? (
          <div className="announcement-detail-list">
            {displayedAnnouncements.map((announcement) => (
              <section className="announcement-detail-item" key={announcement.id || announcement.flyerUrl}>
                <img
                  className="announcement-detail-flyer"
                  src={announcement.flyerUrl}
                  alt="Flyer publié par Lama Market"
                  loading="lazy"
                />
                <p className="announcement-detail-text">{announcement.text}</p>
              </section>
            ))}
          </div>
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
