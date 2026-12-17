import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Image as ImageIcon, ImageOff, X, Maximize2 } from "lucide-react";

const money = new Intl.NumberFormat("fr-HT", {
  style: "currency",
  currency: "HTG",
  maximumFractionDigits: 2,
});

export default function ProductDetailDialog({ product, open, onOpenChange }) {
  const dialogRef = useRef(null);
  const fullscreenCloseRef = useRef(null);
  const images = useMemo(() => {
    const gallery = Array.isArray(product?.images) ? product.images : [];
    const usable = gallery
      .filter((image) => image?.url)
      .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));

    if (!usable.length && product?.image_url) {
      return [{ id: "main", url: product.image_url, altText: product.name }];
    }
    if (product?.image_url && !usable.some((image) => image.url === product.image_url)) {
      return [{ id: "main", url: product.image_url, altText: product.name }, ...usable];
    }
    return usable;
  }, [product]);

  const [activeIndex, setActiveIndex] = useState(0);
  const [failedImageUrls, setFailedImageUrls] = useState(() => new Set());
  const [expandedImage, setExpandedImage] = useState(false);
  const markImageFailed = (url) => setFailedImageUrls((current) => new Set(current).add(url));

  const changeImage = (direction) => {
    if (images.length < 2) return;
    setActiveIndex((current) => (current + direction + images.length) % images.length);
    setExpandedImage(false);
  };

  useEffect(() => {
    setActiveIndex(0);
    setFailedImageUrls(new Set());
    setExpandedImage(false);
  }, [product?.id, open]);

  useEffect(() => {
    if (!open) return undefined;

    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key === "Escape") onOpenChange(false);
      if (images.length > 1 && event.key === "ArrowRight") changeImage(1);
      if (images.length > 1 && event.key === "ArrowLeft") changeImage(-1);
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, onOpenChange, images.length]);

  useEffect(() => {
    if (!expandedImage) return undefined;
    const previouslyFocused = document.activeElement;
    fullscreenCloseRef.current?.focus({ preventScroll: true });
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [expandedImage]);

  if (!product || !open || typeof document === "undefined") return null;

  const activeImage = images[activeIndex];
  const activeImageFailed = !activeImage || failedImageUrls.has(activeImage.url);

  return createPortal(
    <>
      <div
        className="product-detail-overlay"
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) onOpenChange(false);
        }}
      >
        <div
          ref={dialogRef}
          className="product-detail-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-detail-title"
          aria-describedby="product-detail-description"
          tabIndex={-1}
        >
          <div className="product-detail-layout">
            <div className="product-detail-media">
              <div className="product-detail-main-image">
                {activeImage && !activeImageFailed ? (
                  <button
                    type="button"
                    className="product-detail-image-expand"
                    onClick={() => setExpandedImage(true)}
                    aria-label="Afficher la photo en plein écran"
                  >
                    <img
                      src={activeImage.url}
                      alt={activeImage.altText || product.name}
                      onError={() => markImageFailed(activeImage.url)}
                    />
                    <span><Maximize2 size={15} aria-hidden="true" /> Agrandir la photo</span>
                  </button>
                ) : (
                  <div className="product-detail-no-image product-detail-image-unavailable" role="status">
                    {activeImage ? <ImageOff size={34} aria-hidden="true" /> : <ImageIcon size={34} aria-hidden="true" />}
                    <span>{activeImage ? "Aperçu indisponible. Vérifiez votre connexion." : "Image non disponible"}</span>
                  </div>
                )}
                {images.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="product-detail-arrow previous"
                      onClick={() => changeImage(-1)}
                      aria-label="Photo précédente"
                    >
                      <ChevronLeft />
                    </button>
                    <button
                      type="button"
                      className="product-detail-arrow next"
                      onClick={() => changeImage(1)}
                      aria-label="Photo suivante"
                    >
                      <ChevronRight />
                    </button>
                    <span className="product-detail-image-count">
                      {activeIndex + 1} / {images.length}
                    </span>
                  </>
                )}
              </div>

              {images.length > 1 && (
                <div className="product-detail-thumbnails" aria-label="Autres photos du produit">
                  {images.map((image, index) => (
                    <button
                      type="button"
                      key={image.id || image.url}
                      className={index === activeIndex ? "selected" : ""}
                      onClick={() => { setActiveIndex(index); setExpandedImage(false); }}
                      aria-label={"Afficher la photo " + (index + 1)}
                      aria-pressed={index === activeIndex}
                    >
                      {failedImageUrls.has(image.url) ? (
                        <ImageOff size={18} aria-hidden="true" />
                      ) : (
                        <img
                          src={image.url}
                          alt={image.altText || ("Photo " + (index + 1) + " de " + product.name)}
                          onError={() => markImageFailed(image.url)}
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <section className="product-detail-copy">
              <div className="product-detail-heading">
                <span className="product-category">{product.category_name || product.category}</span>
                <h2 id="product-detail-title" className="product-detail-title">{product.name}</h2>
                <p className="product-detail-meta">
                  {Number(product.stock ?? 0) > 0 ? "Disponible" : "Indisponible"}
                  {product.sku ? " · Réf. " + product.sku : ""}
                </p>
              </div>

              <div className="product-detail-price">
                <strong>{money.format(Number(product.price) || 0)}</strong>
                {product.old_price && Number(product.old_price) > Number(product.price) && (
                  <del>{money.format(Number(product.old_price))}</del>
                )}
              </div>

              <div className="product-detail-description">
                <h3>Description</h3>
                <p id="product-detail-description">
                  {product.description?.trim() || "Aucune description supplémentaire n’a été renseignée pour ce produit."}
                </p>
              </div>

              {product.badge && <span className="product-detail-badge">{product.badge}</span>}
              <p className="product-detail-stock">
                {Number(product.stock ?? 0) > 0
                  ? product.stock + " en stock"
                  : "Actuellement en rupture de stock"}
              </p>
            </section>
          </div>

          <button
            type="button"
            className="product-detail-close"
            aria-label="Fermer les détails du produit"
            onClick={() => onOpenChange(false)}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {expandedImage && activeImage && !activeImageFailed && (
        <div
          className="product-image-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={"Photo complète de " + product.name}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setExpandedImage(false);
            }
            if (event.key === "Tab") {
              event.preventDefault();
              fullscreenCloseRef.current?.focus();
            }
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setExpandedImage(false);
          }}
        >
          <button
            ref={fullscreenCloseRef}
            type="button"
            className="product-image-fullscreen-close"
            onClick={() => setExpandedImage(false)}
            aria-label="Fermer la photo agrandie"
          >
            <X size={22} />
          </button>
          <img src={activeImage.url} alt={activeImage.altText || product.name} />
          <span>{product.name} · Appuyez sur Échap pour fermer</span>
        </div>
      )}
    </>,
    document.body
  );
}
