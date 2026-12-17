import { useEffect, useMemo, useState } from "react";
import ProductDetailDialog from "../components/site/ProductDetailDialog";
import AccountMenu from "../components/site/AccountMenu";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Search, ShoppingBasket, Leaf, Truck, ShieldCheck, Clock3, Wifi, WifiOff,
  ChevronRight, SlidersHorizontal, PackageSearch, ImageOff, Navigation,
} from "lucide-react";
import { getCatalog, addCartItem, getStorefrontSettings } from "../lib/commerce";
import { authClient, getAccessToken } from "../lib/auth-client";
import { useRealtimeSync } from "../lib/useRealtimeSync";
import { useStoreNavigation } from "../lib/store-navigation";

export const Route = createFileRoute("/")({
  component: HomePage,
});

const CATEGORIES = [
  { value: "tous", label: "Tous les produits" },
  { value: "epicerie", label: "Épicerie" },
  { value: "maison", label: "Maison" },
  { value: "beaute", label: "Beauté" },
  { value: "electronique", label: "Électronique" },
  { value: "mode", label: "Mode" },
  { value: "bons-plans", label: "Bons plans" },
];

const money = new Intl.NumberFormat("fr-HT", {
  style: "currency",
  currency: "HTG",
  maximumFractionDigits: 2,
});

function formatPrice(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? money.format(amount) : "Prix sur demande";
}

function HomePage() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [coverUrl, setCoverUrl] = useState("");
  const [announcements, setAnnouncements] = useState([]);
  const [announcementIndex, setAnnouncementIndex] = useState(0);
  const [announcementPaused, setAnnouncementPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [cartNotice, setCartNotice] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("tous");
  const [sort, setSort] = useState("featured");
  const [storeLocation, setStoreLocation] = useState(null);
  const [directionsMessage, setDirectionsMessage] = useState("");
  const { openMapPreview, isActive, showMap } = useStoreNavigation();

  async function loadProducts() {
    setLoading(true);
    setError(false);
    try {
      const [result, appearance] = await Promise.all([
        getCatalog(),
        getStorefrontSettings().catch(() => ({ heroCoverUrl: "" })),
      ]);
      setProducts(result.products ?? []);
      setCategories(result.categories ?? []);
      setCoverUrl(appearance.heroCoverUrl || "");
      setStoreLocation(appearance.storeLocation || null);
      const activeAnnouncements = Array.isArray(appearance.announcements)
        ? appearance.announcements
        : appearance.announcement ? [appearance.announcement] : [];
      setAnnouncements(activeAnnouncements.filter((item) => item?.isActive && item?.text && item?.flyerUrl));
    } catch (loadError) {
      // Never expose database or infrastructure diagnostics in the public storefront.
      setError(true);
      setProducts([]);
      setCategories([]);
      setCoverUrl("");
      setAnnouncements([]);
    } finally {
      setLoading(false);
    }
  }

  function locateLamaMarket() {
    if (isActive) {
      showMap();
      return;
    }
    if (!storeLocation) {
      setDirectionsMessage("Lama Market n'a pas encore enregistré sa position officielle.");
      return;
    }
    const destinationLatitude = Number(storeLocation.latitude);
    const destinationLongitude = Number(storeLocation.longitude);
    if (!Number.isFinite(destinationLatitude) || destinationLatitude < -90 || destinationLatitude > 90 ||
        !Number.isFinite(destinationLongitude) || destinationLongitude < -180 || destinationLongitude > 180) {
      setDirectionsMessage("La position officielle de Lama Market n'est pas valide. Vérifiez les paramètres de la boutique.");
      return;
    }

    setDirectionsMessage("");
    openMapPreview({
      latitude: destinationLatitude,
      longitude: destinationLongitude,
      label: "Lama Market",
    });
  }

  useEffect(() => {
    void loadProducts();
  }, []);

  useEffect(() => {
    const updateNetworkStatus = () => setIsOnline(navigator.onLine);
    updateNetworkStatus();
    window.addEventListener("online", updateNetworkStatus);
    window.addEventListener("offline", updateNetworkStatus);
    return () => {
      window.removeEventListener("online", updateNetworkStatus);
      window.removeEventListener("offline", updateNetworkStatus);
    };
  }, []);

  // Retry quietly while the browser is online. Realtime changes also refresh the page data.
  useEffect(() => {
    if (!error || !isOnline) return undefined;
    const retryTimer = window.setTimeout(() => {
      void loadProducts();
    }, 8000);
    return () => window.clearTimeout(retryTimer);
  }, [error, isOnline]);

  useEffect(() => {
    setAnnouncementIndex(0);
  }, [announcements.length]);

  useEffect(() => {
    if (announcements.length < 2 || announcementPaused) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const rotation = window.setInterval(() => {
      if (!document.hidden) {
        setAnnouncementIndex((current) => (current + 1) % announcements.length);
      }
    }, 9000);
    return () => window.clearInterval(rotation);
  }, [announcements.length, announcementPaused]);

    useRealtimeSync(loadProducts);

  const visibleProducts = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("fr");
    let result = products.filter((product) => {
      const matchesCategory = category === "tous" || product.category === category;
      const searchable = [product.name, product.description, product.category, product.category_name]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("fr");
      return matchesCategory && (!normalized || searchable.includes(normalized));
    });

    if (sort === "price-asc") result = [...result].sort((a, b) => Number(a.price) - Number(b.price));
    if (sort === "price-desc") result = [...result].sort((a, b) => Number(b.price) - Number(a.price));
    if (sort === "name") result = [...result].sort((a, b) => a.name.localeCompare(b.name, "fr"));
    return result;
  }, [products, query, category, sort]);

  return (
    <main className="site-shell">
      <div className="announcement">
        <span><Truck size={15} /> Votre marché de proximité, en ligne</span>
        <span className="announcement-note">Lama Market · Cap-Haïtien</span>
      </div>

      <header className="site-header">
        <a className="brand" href="/" aria-label="Lama Market, accueil">
          <span className="brand-mark"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true" className="brand-logo-icon" width="32" height="32" /></span>
          <span className="brand-name">Lama <strong>Market</strong><small>FRAÎCHEUR & BONNES AFFAIRES</small></span>
        </a>
        <nav className="header-links" aria-label="Navigation principale">
          <a className="active" href="#catalogue">Accueil</a>
          <a href="#categories">Catégories</a>
          <a href="#avantages">Nos engagements</a>
        </nav>
        <div className="header-actions">
          <AccountMenu compact />
          <a className="header-cta" href="/panier"><ShoppingBasket size={17} /> Mon panier</a>
        </div>
      </header>

      {announcements.length > 0 && (() => {
        const currentAnnouncement = announcements[announcementIndex % announcements.length];
        return (
          <div
            className="store-announcement-float"
            onMouseEnter={() => setAnnouncementPaused(true)}
            onMouseLeave={() => setAnnouncementPaused(false)}
            onFocus={() => setAnnouncementPaused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setAnnouncementPaused(false);
            }}
          >
            <Link to="/annonce" className="store-announcement-teaser" aria-label="Ouvrir les annonces de Lama Market" aria-live="off">
              <img src={currentAnnouncement.flyerUrl} alt="" loading="lazy" />
              <span className="store-announcement-teaser-copy">
                <small>Annonce {announcements.length > 1 ? (announcementIndex + 1) + " / " + announcements.length : "Lama Market"}</small>
                <strong>{currentAnnouncement.text}</strong>
              </span>
              <ChevronRight size={15} aria-hidden="true" />
            </Link>
            {announcements.length > 1 && (
              <button
                type="button"
                className="store-announcement-next"
                aria-label="Afficher l’annonce suivante"
                onClick={() => setAnnouncementIndex((current) => (current + 1) % announcements.length)}
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })()}

      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow"><span className="eyebrow-dot" /> LE BON CHOIX, AU BON ENDROIT</span>
          <h1>Vos essentiels,<br />à portée de <em>clic.</em></h1>
          <p>Parcourez le catalogue Lama Market et retrouvez vos produits du quotidien dans un espace simple, pratique et accessible.</p>
          <a className="primary-button" href="#catalogue">Découvrir le catalogue <ChevronRight size={18} /></a>
          <div className="store-directions-action">
            <button type="button" className="store-directions-button" onClick={locateLamaMarket} disabled={!storeLocation}>
              <Navigation size={17} aria-hidden="true" />
              {isActive ? "Voir mon trajet" : "Trouver Lama"}
            </button>
            <small>{storeLocation ? "La carte s'ouvre dans Lama Market. Cliquez sur « Commencer » pour calculer le trajet." : "La position de la boutique sera publiée par l'administration."}</small>
            {directionsMessage&&<p className="store-directions-message" role="status" aria-live="polite">{directionsMessage}</p>}
            <small className="store-directions-privacy">Le GPS sert à calculer le trajet et à actualiser votre position pendant la navigation.</small>
          </div>
          <div className="hero-trust"><span><ShieldCheck size={16} /> Sélection de produits</span><span><Clock3 size={16} /> Catalogue actualisé</span></div>
        </div>
        <div className="hero-art hero-cover-art">
          {coverUrl ? (
            <img
              className="hero-cover-image"
              src={coverUrl}
              alt="Une cliente découvre les produits et les rayons de Lama Market"
              width="384"
              height="384"
              fetchPriority="high"
              onError={() => setCoverUrl("")}
            />
          ) : (
            <div className="hero-connection-state" role="status" aria-live="polite">
              <div className="hero-connection-logo">
                <img src="/images/lama-market-logo.svg" alt="Lama Market" />
              </div>
              <div className="hero-connection-indicator">
                {isOnline ? <Wifi size={19} aria-hidden="true" /> : <WifiOff size={19} aria-hidden="true" />}
                <span>{!isOnline ? "Connectez-vous à une source Internet" : error || loading ? "Synchronisation en cours" : "Connexion Internet active"}</span>
              </div>
              {(loading || error) && <span className="hero-connection-spinner" aria-hidden="true" />}
            </div>
          )}
          <span className="hero-image-tag">Lama Market · Qualité, variété au meilleur prix</span>
        </div>
      </section>

      <section className="benefits" id="avantages">
        <div><span className="benefit-icon"><Truck size={19} /></span><span><strong>Pratique</strong><small>Un catalogue accessible partout</small></span></div>
        <div><span className="benefit-icon"><ShieldCheck size={19} /></span><span><strong>Clair et transparent</strong><small>Prix et informations visibles</small></span></div>
        <div><span className="benefit-icon"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true" className="service-logo-icon" width="25" height="25" /></span><span><strong>Votre marché</strong><small>Une sélection pour le quotidien</small></span></div>
      </section>

      <section className="catalog-section" id="catalogue">
        <div className="section-heading">
          <div><span className="section-kicker">LE CATALOGUE</span><h2>Tous les produits</h2><p>Explorez les articles disponibles chez Lama Market.</p></div>
          <span className="product-count">{products.length} produit{products.length > 1 ? "s" : ""}</span>
        </div>

        {cartNotice && <div className="form-message" role="status" aria-live="polite">{cartNotice}<button type="button" onClick={()=>setCartNotice("")} aria-label="Fermer">×</button></div>}
        <div className="catalog-sticky-controls">
        <div className="catalog-tools">
          <label className="search-box">
            <Search size={19} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un produit..." aria-label="Rechercher un produit" />
            {query && <button type="button" onClick={() => setQuery("")} aria-label="Effacer la recherche">×</button>}
          </label>
          <label className="sort-box"><SlidersHorizontal size={17} /><span className="sr-only">Trier les produits</span>
            <select value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="featured">Ordre conseillé</option>
              <option value="price-asc">Prix croissant</option>
              <option value="price-desc">Prix décroissant</option>
              <option value="name">Nom du produit</option>
            </select>
          </label>
        </div>

        <div className="category-list" id="categories" aria-label="Filtrer par catégorie">
          {[{value:"tous",label:"Tous les produits"},...categories.map((item)=>({value:item.slug,label:item.name}))].map((item) => (
            <button key={item.value} type="button" className={category === item.value ? "category-chip selected" : "category-chip"} onClick={() => setCategory(item.value)}>
              {item.label}
            </button>
          ))}
        </div>
        </div>

        {loading || error ? (
          <div
            className="catalog-message catalog-sync-message"
            role="status"
            aria-live="polite"
            aria-label={!isOnline ? "Connexion Internet requise" : "Synchronisation automatique en cours"}
          >
            <img className="catalog-sync-logo" src="/images/lama-market-logo.svg" alt="Lama Market" />
            <span className="catalog-sync-spinner" aria-hidden="true" />
            <span className="sr-only">{!isOnline ? "Connectez-vous à une source Internet." : "Synchronisation automatique en cours."}</span>
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="catalog-message">
            <PackageSearch size={34} />
            <strong>{products.length ? "Aucun produit ne correspond à votre recherche." : "Aucun produit disponible pour le moment."}</strong>
            <p>{products.length ? "Essayez un autre mot-clé ou une autre catégorie." : "Les produits ajoutés au catalogue apparaîtront ici."}</p>
            {products.length > 0 && <button className="retry-button" type="button" onClick={() => { setQuery(""); setCategory("tous"); }}>Réinitialiser les filtres</button>}
          </div>
        ) : (
          <div className="product-grid">
            {visibleProducts.map((product) => <ProductCard key={product.id} product={product} onAdd={async () => { try { const session = await authClient?.getSession(); if (!session?.data?.user) { window.location.href = "/auth"; return; } const token = await getAccessToken(); await addCartItem({ data: { token, productId: product.id, quantity: 1 } }); setCartNotice(product.name+" ajouté au panier. Vous pouvez continuer vos achats."); } catch (error) { window.alert(error.message || "Impossible d’ajouter ce produit."); } }} />)}
          </div>
        )}
      </section>

      <footer className="site-footer">
        <a className="brand footer-brand" href="#"><span className="brand-mark"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true" className="brand-logo-icon" width="30" height="30" /></span><span className="brand-name">Lama <strong>Market</strong><small>FRAÎCHEUR & BONNES AFFAIRES</small></span></a>
        <p>Votre marché en ligne, à Cap-Haïtien.</p>
        <span>© {new Date().getFullYear()} Lama Market. Tous droits réservés.</span>
      </footer>
    </main>
  );
}

function ProductCard({ product, onAdd }) {
  const categoryName = product.category_name || CATEGORIES.find((item) => item.value === product.category)?.label || product.category;
  const gallery = Array.isArray(product.images) ? product.images : [];
  const mainImage = gallery.find((image) => image.isPrimary)?.url || gallery[0]?.url || product.image_url;
  const available = Number(product.stock ?? 0) > 0;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [imageUnavailable, setImageUnavailable] = useState(false);
  useEffect(() => setImageUnavailable(false), [mainImage]);
  return (
    <article className="product-card">
      <button type="button" className="product-image-wrap product-image-open" onClick={() => setDetailsOpen(true)} aria-label={`Voir les détails et les photos de ${product.name}`}>
        {mainImage && !imageUnavailable ? (
          <img className="product-image" src={mainImage} alt={product.name} loading="lazy" onError={() => setImageUnavailable(true)} />
        ) : (
          <span className="product-placeholder product-image-unavailable">
            <ImageOff size={26} aria-hidden="true" />
            <span>{mainImage ? "Photo indisponible" : "Aucune photo disponible"}</span>
          </span>
        )}
        {product.badge && <span className="product-badge">{product.badge}</span>}
        {!available && <span className="stock-badge">Épuisé</span>}
        <span className="product-image-view-hint">Voir le produit</span>
      </button>
      <div className="product-info">
        <span className="product-category">{categoryName}</span>
        <h3>{product.name}</h3>
        {product.description && <p className="product-description">{product.description}</p>}
        <div className="product-bottom">
          <div><strong className="product-price">{formatPrice(product.price)}</strong>{product.old_price && Number(product.old_price) > Number(product.price) && <del>{formatPrice(product.old_price)}</del>}</div>
          <span className={available ? "stock-status" : "stock-status unavailable"}>{available ? "Disponible" : "Indisponible"}</span>
        </div>
        <button className="add-cart-button" type="button" disabled={!available} onClick={onAdd}>Ajouter au panier</button>
      </div>
      <ProductDetailDialog product={product} open={detailsOpen} onOpenChange={setDetailsOpen} />
    </article>
  );
}
