import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatPrice } from "@/lib/cart";

/**
 * Shared product image lightbox for the storefront and management workspace.
 * Uses only images already attached to the product; it never invents gallery URLs.
 */
export default function ProductImageViewer({ product, open, onOpenChange }) {
  const images = useMemo(() => {
    if (!product) return [];
    const gallery = Array.isArray(product.images) ? product.images : [];
    const normalized = gallery
      .map((image) => ({
        id: image.id || image.storage_key || image.url,
        url: image.url,
        alt: image.altText || image.alt_text || product.name,
        primary: Boolean(image.isPrimary || image.is_primary),
      }))
      .filter((image) => image.url);
    const mainUrl = product.image_url || product.imageUrl;
    if (mainUrl && !normalized.some((image) => image.url === mainUrl)) {
      normalized.unshift({ id: "main", url: mainUrl, alt: product.name, primary: true });
    }
    normalized.sort((a, b) => Number(b.primary) - Number(a.primary));
    return normalized;
  }, [product]);

  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex(0);
  }, [product?.id, open]);

  useEffect(() => {
    if (!open || images.length < 2) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "ArrowRight") setActiveIndex((index) => (index + 1) % images.length);
      if (event.key === "ArrowLeft") setActiveIndex((index) => (index - 1 + images.length) % images.length);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, images.length]);

  const active = images[activeIndex];
  const price = product?.price != null ? formatPrice(product.price) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="product-viewer-dialog max-w-5xl gap-0 overflow-hidden p-0">
        {product && (
          <div className="product-viewer-layout">
            <section className="product-viewer-media" aria-label="Photos du produit">
              <div className="product-viewer-main">
                {active ? (
                  <img src={active.url} alt={active.alt || product.name} />
                ) : (
                  <div className="product-viewer-empty"><ImageIcon size={38} /><span>Aucune photo disponible</span></div>
                )}
                {images.length > 1 && (
                  <>
                    <button type="button" className="product-viewer-arrow previous" onClick={() => setActiveIndex((index) => (index - 1 + images.length) % images.length)} aria-label="Photo précédente"><ChevronLeft /></button>
                    <button type="button" className="product-viewer-arrow next" onClick={() => setActiveIndex((index) => (index + 1) % images.length)} aria-label="Photo suivante"><ChevronRight /></button>
                    <span className="product-viewer-counter">{activeIndex + 1} / {images.length}</span>
                  </>
                )}
              </div>
              {images.length > 1 && (
                <div className="product-viewer-thumbnails" aria-label="Choisir une photo">
                  {images.map((image, index) => (
                    <button type="button" key={image.id || image.url} className={index === activeIndex ? "selected" : ""} onClick={() => setActiveIndex(index)} aria-label={`Afficher la photo ${index + 1}`} aria-pressed={index === activeIndex}>
                      <img src={image.url} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="product-viewer-details">
              <DialogHeader>
                <DialogTitle className="product-viewer-title">{product.name}</DialogTitle>
                <DialogDescription>{product.category_name || product.category || "Produit Lama Market"}</DialogDescription>
              </DialogHeader>
              {price && <strong className="product-viewer-price">{price}</strong>}
              {product.old_price && Number(product.old_price) > Number(product.price) && <del className="product-viewer-old-price">{formatPrice(product.old_price)}</del>}
              <div className="product-viewer-description">
                <h3>Description</h3>
                <p>{product.description?.trim() || "Aucune description supplémentaire n'a été renseignée pour ce produit."}</p>
              </div>
              <div className="product-viewer-meta">
                {product.sku && <span>Référence : {product.sku}</span>}
                {product.stock != null && <span>Stock : {Number(product.stock) > 0 ? "Disponible" : "Indisponible"}</span>}
                <span>{images.length} photo{images.length > 1 ? "s" : ""}</span>
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
