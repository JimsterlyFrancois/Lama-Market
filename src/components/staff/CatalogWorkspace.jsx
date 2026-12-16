import { useEffect, useState } from "react";
import {
  adminImportProductImage,
  deleteCatalogProductDraft,
  getCatalogPublicationWorkspace,
  publishCatalogProductDraft,
  saveCatalogProductDraft,
  searchProductImages,
} from "../../lib/commerce";
import { getAccessToken } from "../../lib/auth-client";

const emptyDraft = {
  name: "",
  category: "",
  description: "",
  price: "",
  oldPrice: "",
  stock: "0",
  lowStockThreshold: "5",
  sku: "",
  imageUrl: "",
  imageKey: "",
  imageAttribution: "",
  imageSourceUrl: "",
  imageCreator: "",
  imageLicense: "",
  imageLicenseUrl: "",
};

export default function CatalogWorkspace() {
  const [draft, setDraft] = useState(emptyDraft);
  const [draftId, setDraftId] = useState("");
  const [categories, setCategories] = useState([]);
  const [savedDrafts, setSavedDrafts] = useState([]);
  const [results, setResults] = useState([]);
  const [resultPage, setResultPage] = useState(1);
  const [resultTotal, setResultTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [searchBusy, setSearchBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function loadWorkspace() {
    try {
      const token = await getAccessToken();
      const data = await getCatalogPublicationWorkspace({ data: { token } });
      setCategories(data.categories || []);
      setSavedDrafts(data.drafts || []);
      setError("");
    } catch (cause) {
      setError(cause.message || "Impossible de charger l'espace de publication.");
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await getAccessToken();
        const data = await getCatalogPublicationWorkspace({ data: { token } });
        if (!active) return;
        setCategories(data.categories || []);
        setSavedDrafts(data.drafts || []);
        setError("");
      } catch (cause) {
        if (active) setError(cause.message || "Impossible de charger l'espace de publication.");
      }
    })();
    return () => { active = false; };
  }, []);

  function update(field, value) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  async function searchImages(page = 1) {
    if (draft.name.trim().length < 2) {
      setNotice("Saisissez le nom du produit avant de rechercher une image.");
      return;
    }
    setSearchBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      const response = await searchProductImages({
        data: { token, query: draft.name.trim(), page },
      });
      setResults(response.results || []);
      setResultPage(response.page || page);
      setResultTotal(response.total || 0);
      if (!response.results?.length) setNotice("Aucune image trouvée. Essayez un nom plus précis.");
    } catch (cause) {
      setNotice(cause.message || "La recherche d'images est indisponible.");
    } finally {
      setSearchBusy(false);
    }
  }

  async function chooseImage(image) {
    setBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      const imported = await adminImportProductImage({ data: { token, imageId: image.id } });
      setDraft(current => ({
        ...current,
        imageUrl: imported.publicUrl,
        imageKey: imported.key,
        imageAttribution: imported.attribution || "",
        imageSourceUrl: imported.sourceUrl || "",
        imageCreator: imported.creatorName || imported.creator || "",
        imageLicense: imported.license || "",
        imageLicenseUrl: imported.licenseUrl || "",
      }));
      setNotice("Photo importée et ajoutée à cette fiche en préparation.");
    } catch (cause) {
      setNotice(cause.message || "Impossible d'importer cette image.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(event) {
    event?.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      const saved = await saveCatalogProductDraft({
        data: { token, draftId: draftId || null, payload: draft },
      });
      setDraftId(saved.id);
      await loadWorkspace();
      setNotice("Brouillon enregistré. Vous pourrez le reprendre dans cet espace.");
    } catch (cause) {
      setNotice(cause.message || "Impossible d'enregistrer le brouillon.");
    } finally {
      setBusy(false);
    }
  }

  async function publishDraft() {
    if (!draft.name.trim() || !draft.category || draft.price === "" || !draft.imageKey) {
      setNotice("Complétez le nom, la catégorie, le prix et choisissez une photo avant de publier.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      const saved = await saveCatalogProductDraft({
        data: { token, draftId: draftId || null, payload: draft },
      });
      const published = await publishCatalogProductDraft({
        data: { token, draftId: saved.id },
      });
      setDraft(emptyDraft);
      setDraftId("");
      setResults([]);
      setResultPage(1);
      await loadWorkspace();
      setNotice("Produit publié dans le catalogue Lama Market.");
      return published;
    } catch (cause) {
      setNotice(cause.message || "La publication a échoué. Votre brouillon est conservé.");
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(item) {
    setDraft({ ...emptyDraft, ...(item.payload || {}) });
    setDraftId(item.id);
    setResults([]);
    setResultTotal(0);
    setNotice("Brouillon chargé. Vous pouvez le modifier avant publication.");
  }

  async function removeDraft(id) {
    if (!window.confirm("Supprimer définitivement ce brouillon ?")) return;
    setBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      await deleteCatalogProductDraft({ data: { token, draftId: id } });
      if (draftId === id) {
        setDraft(emptyDraft);
        setDraftId("");
      }
      await loadWorkspace();
      setNotice("Brouillon supprimé.");
    } catch (cause) {
      setNotice(cause.message || "Impossible de supprimer ce brouillon.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="commerce-panel staff-section">
      <div className="staff-section-heading">
        <div>
          <span className="section-kicker">PUBLICATION DU CATALOGUE</span>
          <h2>Créer une fiche produit</h2>
        </div>
        <span className="staff-count">{savedDrafts.length} brouillon(s)</span>
      </div>
      <p className="muted-note">
        Recherchez une photo utilisable commercialement, importez-la dans Lama Market,
        complétez la fiche puis publiez. Les clients verront la photo directement dans la boutique.
      </p>
      {error && <p className="form-message" role="alert">{error}</p>}
      {notice && <p className="form-message" role="status">{notice}</p>}

      <div className="product-image-search-toolbar">
        <div>
          <strong>Vous n'avez pas de bonne photo ?</strong>
          <small>Recherchez par nom de produit. Les images proposées sont filtrées selon leurs licences.</small>
        </div>
        <button type="button" className="account-submit" disabled={busy || searchBusy || draft.name.trim().length < 2} onClick={() => searchImages(1)}>
          {searchBusy ? "Recherche…" : "Rechercher une photo"}
        </button>
      </div>

      {results.length > 0 && <>
        <div className="product-image-results" aria-label="Résultats de recherche d'images">
          {results.map(image => (
            <article className="product-image-result" key={image.id}>
              <img src={image.thumbnail} alt={image.title || "Photo de produit"} loading="lazy" />
              <div className="product-image-result-info">
                <strong>{image.title}</strong>
                <small>{image.creator} · {image.license?.toUpperCase()} {image.licenseVersion}</small>
                {image.sourceUrl && <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer">Voir la provenance</a>}
              </div>
              <button type="button" className="account-submit" disabled={busy} onClick={() => chooseImage(image)}>Utiliser cette photo</button>
            </article>
          ))}
        </div>
        <div className="address-actions">
          <button type="button" className="text-button" disabled={searchBusy || resultPage <= 1} onClick={() => searchImages(resultPage - 1)}>Précédent</button>
          <span className="muted-note">Page {resultPage} · {resultTotal} résultat(s)</span>
          <button type="button" className="text-button" disabled={searchBusy || resultPage * 20 >= resultTotal} onClick={() => searchImages(resultPage + 1)}>Suivant</button>
        </div>
      </>}

      {draft.imageUrl && <div className="admin-image-preview-wrap">
        <img src={draft.imageUrl} alt={"Aperçu de " + (draft.name || "la photo choisie")} className="admin-image-preview" />
        <div className="product-image-credit">
          <strong>Photo importée dans Lama Market</strong>
          <small>{draft.imageCreator} · {draft.imageLicense}</small>
          {draft.imageSourceUrl && <a href={draft.imageSourceUrl} target="_blank" rel="noopener noreferrer">Source de l'image</a>}
          {draft.imageLicenseUrl && <a href={draft.imageLicenseUrl} target="_blank" rel="noopener noreferrer">Conditions de licence</a>}
        </div>
      </div>}

      <form className="account-form" onSubmit={saveDraft}>
        <div className="form-two">
          <label>Nom du produit
            <input required maxLength={180} value={draft.name} onChange={event => update("name", event.target.value)} />
          </label>
          <label>Catégorie
            <select required value={draft.category} onChange={event => update("category", event.target.value)}>
              <option value="">Choisir une catégorie</option>
              {categories.map(category => <option key={category.slug} value={category.slug}>{category.name}</option>)}
            </select>
          </label>
        </div>
        <div className="form-two">
          <label>Prix de vente (HTG)
            <input type="number" min="0" step="0.01" required value={draft.price} onChange={event => update("price", event.target.value)} />
          </label>
          <label>Prix normal (facultatif)
            <input type="number" min="0" step="0.01" value={draft.oldPrice} onChange={event => update("oldPrice", event.target.value)} />
          </label>
        </div>
        <div className="form-two">
          <label>Stock initial
            <input type="number" min="0" step="1" required value={draft.stock} onChange={event => update("stock", event.target.value)} />
          </label>
          <label>Référence / SKU
            <input maxLength={80} value={draft.sku} onChange={event => update("sku", event.target.value)} />
          </label>
        </div>
        <label>Description
          <textarea maxLength={2000} rows={4} value={draft.description} onChange={event => update("description", event.target.value)} />
        </label>
        <label>Photo choisie
          <input readOnly value={draft.imageKey ? "Photo importée et prête à publier" : "Aucune photo choisie"} />
        </label>
        <div className="address-actions">
          <button type="submit" className="text-button" disabled={busy}>Enregistrer le brouillon</button>
          <button type="button" className="account-submit" disabled={busy} onClick={publishDraft}>Publier le produit</button>
        </div>
      </form>

      {savedDrafts.length > 0 && <div className="staff-stock-list">
        <h3>Brouillons enregistrés</h3>
        {savedDrafts.map(item => (
          <div className="staff-stock-row" key={item.id}>
            <div className="staff-stock-info">
              <strong>{item.payload?.name || "Produit sans nom"}</strong>
              <small>Modifié le {new Date(item.updated_at).toLocaleString("fr-FR")}</small>
            </div>
            <button type="button" className="text-button" disabled={busy} onClick={() => openDraft(item)}>Reprendre</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => removeDraft(item.id)}>Supprimer</button>
          </div>
        ))}
      </div>}
    </section>
  );
}
