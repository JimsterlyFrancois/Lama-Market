import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Image as ImageIcon, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

const money = new Intl.NumberFormat("fr-HT", {
  style: "currency",
  currency: "HTG",
  maximumFractionDigits: 2,
});

export default function ProductDetailDialog({ product, open, onOpenChange }) {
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
  useEffect(() => setActiveIndex(0), [product?.id, open]);

  if (!product) return null;
  const activeImage = images[activeIndex];
  const changeImage = (direction) => {
    if (images.length < 2) return;
    setActiveIndex((current) => (current + direction + images.length) % images.length);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="product-detail-overlay" />
        <DialogPrimitive.Content className="product-detail-dialog" aria-describedby="product-detail-description">
        <div className="product-detail-layout">
          <div className="product-detail-media">
            <div className="product-detail-main-image">
              {activeImage ? (
                <img src={activeImage.url} alt={activeImage.altText || product.name} />
              ) : (
                <div className="product-detail-no-image"><ImageIcon size={34} /><span>Image non disponible</span></div>
              )}
              {images.length > 1 && (
                <>
                  <button type="button" className="product-detail-arrow previous" onClick={() => changeImage(-1)} aria-label="Photo précédente"><ChevronLeft /></button>
                  <button type="button" className="product-detail-arrow next" onClick={() => changeImage(1)} aria-label="Photo suivante"><ChevronRight /></button>
                  <span className="product-detail-image-count">{activeIndex + 1} / {images.length}</span>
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
                    onClick={() => setActiveIndex(index)}
                    aria-label={`Afficher la photo ${index + 1}`}
                    aria-pressed={index === activeIndex}
                  >
                    <img src={image.url} alt={image.altText || `Photo ${index + 1} de ${product.name}`} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <section className="product-detail-copy">
            <div className="product-detail-heading">
              <span className="product-category">{product.category_name || product.category}</span>
              <DialogPrimitive.Title className="product-detail-title">{product.name}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="product-detail-meta">
                {Number(product.stock ?? 0) > 0 ? "Disponible" : "Indisponible"}
                {product.sku ? ` · Réf. ${product.sku}` : ""}
              </DialogPrimitive.Description>
            </div>
            <div className="product-detail-price">
              <strong>{money.format(Number(product.price) || 0)}</strong>
              {product.old_price && Number(product.old_price) > Number(product.price) && <del>{money.format(Number(product.old_price))}</del>}
            </div>
            <div className="product-detail-description">
              <h3>Description</h3>
              <p id="product-detail-description">{product.description?.trim() || "Aucune description supplémentaire n’a été renseignée pour ce produit."}</p>
            </div>
            {product.badge && <span className="product-detail-badge">{product.badge}</span>}
            <p className="product-detail-stock">{Number(product.stock ?? 0) > 0 ? `${product.stock} en stock` : "Actuellement en rupture de stock"}</p>
          </section>
        </div>
        <DialogPrimitive.Close className="product-detail-close" aria-label="Fermer"><X size={18} /></DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
