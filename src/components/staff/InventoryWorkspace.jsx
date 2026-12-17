import { useEffect, useMemo, useState } from "react";
import { getAccessToken } from "../../lib/auth-client";
import { staffListStockMovements } from "../../lib/commerce";
import { retryTransientRequest } from "../../lib/resilient-load";
import "./InventoryWorkspace.css";

const tabs = [
  { id: "overview", label: "Vue générale" },
  { id: "products", label: "Produits" },
  { id: "alerts", label: "Alertes" },
  { id: "movements", label: "Mouvements" },
  { id: "adjust", label: "Ajuster le stock" },
];

const movementLabels = {
  initial: "Stock initial",
  adjustment: "Ajustement manuel",
  sale: "Vente",
  reservation_release: "Libération de réservation",
  reservation_expired: "Réservation expirée",
  return: "Retour",
};

function stockState(product) {
  const stock = Number(product.stock) || 0;
  const threshold = Number(product.low_stock_threshold) || 0;
  if (stock <= 0) return { label: "Épuisé", tone: "empty" };
  if (stock <= threshold) return { label: "Stock faible", tone: "low" };
  return { label: "Disponible", tone: "good" };
}

function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date indisponible" : date.toLocaleString("fr-FR");
}

export default function InventoryWorkspace({
  products = [],
  unavailable = false,
  busy = false,
  onAdjust,
  onRefresh,
  onSaveThreshold,
}) {
  const [activeTab, setActiveTab] = useState("overview");
  const [thresholdValues, setThresholdValues] = useState({});
  const [savingThresholdFor, setSavingThresholdFor] = useState("");
  const [thresholdNotice, setThresholdNotice] = useState("");
  const [thresholdNoticeError, setThresholdNoticeError] = useState(false);
  const [search, setSearch] = useState("");
  const [productFilter, setProductFilter] = useState("all");
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id || "");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState("");
  const [movements, setMovements] = useState([]);
  const [movementSearch, setMovementSearch] = useState("");
  const [movementLoading, setMovementLoading] = useState(false);
  const [movementError, setMovementError] = useState("");

  const activeProducts = products.filter(product => product.is_active);
  const emptyProducts = activeProducts.filter(product => Number(product.stock) <= 0);
  const lowStockProducts = activeProducts.filter(product => Number(product.stock) > 0 &&
    Number(product.stock) <= Number(product.low_stock_threshold || 0));
  const healthyProducts = activeProducts.length - emptyProducts.length - lowStockProducts.length;
  const totalUnits = activeProducts.reduce((sum, product) => sum + Math.max(0, Number(product.stock) || 0), 0);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("fr");
    return products.filter(product => {
      const matchesQuery = !query ||
        String(product.name || "").toLocaleLowerCase("fr").includes(query) ||
        String(product.sku || "").toLocaleLowerCase("fr").includes(query);
      const matchesFilter = productFilter === "all" ||
        (productFilter === "active" && product.is_active) ||
        (productFilter === "inactive" && !product.is_active);
      return matchesQuery && matchesFilter;
    });
  }, [products, search, productFilter]);

  const visibleMovements = useMemo(() => {
    const query = movementSearch.trim().toLocaleLowerCase("fr");
    if (!query) return movements;
    return movements.filter(item =>
      String(item.product_name || "").toLocaleLowerCase("fr").includes(query) ||
      String(item.sku || "").toLocaleLowerCase("fr").includes(query) ||
      String(item.note || "").toLocaleLowerCase("fr").includes(query) ||
      String(item.actor_name || "").toLocaleLowerCase("fr").includes(query)
    );
  }, [movements, movementSearch]);

  const selectedProduct = products.find(product => product.id === selectedProductId) || null;
  const nextStock = selectedProduct ? Number(selectedProduct.stock) + Number(delta || 0) : null;

  useEffect(() => {
    setThresholdValues(current => {
      const next = { ...current };
      for (const product of products) {
        if (next[product.id] === undefined) next[product.id] = String(product.low_stock_threshold ?? 0);
      }
      return next;
    });
  }, [products]);

  async function saveThreshold(product) {
    const raw = thresholdValues[product.id] ?? String(product.low_stock_threshold ?? 0);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0 || value > 1000000) {
      setThresholdNotice("Le seuil doit être un nombre entier positif ou nul.");
      setThresholdNoticeError(true);
      return;
    }
    setSavingThresholdFor(product.id);
    setThresholdNotice("");
    setThresholdNoticeError(false);
    try {
      const saved = await onSaveThreshold?.(product.id, value);
      if (saved) {
        setThresholdValues(current => ({ ...current, [product.id]: String(value) }));
        setThresholdNotice("Seuil d'alerte enregistré.");
      } else {
        setThresholdNotice("Le seuil n'a pas été enregistré. Vérifiez le message général puis réessayez.");
        setThresholdNoticeError(true);
      }
    } finally {
      setSavingThresholdFor("");
    }
  }

  async function loadMovements() {
    setMovementLoading(true);
    setMovementError("");
    try {
      const token = await retryTransientRequest(() => getAccessToken());
      const rows = await retryTransientRequest(() => staffListStockMovements({ data: { token, limit: 100 } }));
      setMovements(Array.isArray(rows) ? rows : []);
    } catch (error) {
      setMovementError(error.message || "L'historique des mouvements est indisponible.");
    } finally {
      setMovementLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab !== "movements") return;
    let active = true;
    (async () => {
      setMovementLoading(true);
      setMovementError("");
      try {
        const token = await retryTransientRequest(() => getAccessToken());
        const rows = await retryTransientRequest(() => staffListStockMovements({ data: { token, limit: 100 } }));
        if (active) setMovements(Array.isArray(rows) ? rows : []);
      } catch (error) {
        if (active) setMovementError(error.message || "L'historique des mouvements est indisponible.");
      } finally {
        if (active) setMovementLoading(false);
      }
    })();
    return () => { active = false; };
  }, [activeTab]);

  async function submitAdjustment(event) {
    event.preventDefault();
    setFormError("");
    const amount = Number(delta);
    if (!selectedProduct) {
      setFormError("Sélectionnez un produit.");
      return;
    }
    if (!Number.isInteger(amount) || amount === 0) {
      setFormError("Saisissez une quantité entière positive ou négative.");
      return;
    }
    if (nextStock < 0) {
      setFormError("Le stock ne peut pas devenir négatif.");
      return;
    }
    if (!reason.trim()) {
      setFormError("Indiquez le motif de cet ajustement pour conserver un historique compréhensible.");
      return;
    }
    const saved = await onAdjust?.(selectedProduct.id, amount, reason.trim());
    if (saved) {
      setDelta("");
      setReason("");
      setActiveTab("products");
    }
  }

  return (
    <section id="staff-stock" className="commerce-panel staff-section inventory-workspace">
      <div className="staff-section-heading inventory-heading">
        <div>
          <span className="section-kicker">GESTION DES STOCKS</span>
          <h2>Tableau de bord inventaire</h2>
          <p>Consultez les produits, repérez les seuils critiques et tracez chaque mouvement de stock.</p>
        </div>
        <button type="button" className="text-button inventory-refresh" onClick={() => onRefresh?.()} disabled={busy}>
          Actualiser
        </button>
      </div>

      <nav className="inventory-tabs" aria-label="Onglets de l'inventaire" role="tablist">
        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? "inventory-tab is-active" : "inventory-tab"}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
            {tab.id === "alerts" && <span>{emptyProducts.length + lowStockProducts.length}</span>}
          </button>
        ))}
      </nav>

      {unavailable ? (
        <div className="inventory-empty-state" role="status">
          <strong>Les données d'inventaire ne sont pas disponibles.</strong>
          <p>La liste n'est pas considérée comme vide. Actualisez pour réessayer.</p>
          <button type="button" className="account-submit" onClick={() => onRefresh?.()} disabled={busy}>Réessayer</button>
        </div>
      ) : (
        <>
          {activeTab === "overview" && (
            <div className="inventory-panel-body">
              <div className="inventory-metrics">
                <article><small>Produits actifs</small><strong>{activeProducts.length}</strong><span>Références suivies</span></article>
                <article><small>Unités disponibles</small><strong>{totalUnits}</strong><span>Quantité totale en stock</span></article>
                <article><small>Stock faible</small><strong>{lowStockProducts.length}</strong><span>Au seuil ou en dessous</span></article>
                <article><small>Ruptures</small><strong>{emptyProducts.length}</strong><span>Produits actifs sans stock</span></article>
              </div>
              <div className="inventory-overview-grid">
                <section className="inventory-subpanel">
                  <div className="inventory-subpanel-heading"><h3>État du stock</h3><span>{activeProducts.length} produits</span></div>
                  <div className="inventory-status-bars">
                    <div><span>Disponible</span><strong>{healthyProducts}</strong><i><b style={{ width: activeProducts.length ? (healthyProducts / activeProducts.length * 100) + "%" : "0%" }} /></i></div>
                    <div><span>Stock faible</span><strong>{lowStockProducts.length}</strong><i><b style={{ width: activeProducts.length ? (lowStockProducts.length / activeProducts.length * 100) + "%" : "0%" }} /></i></div>
                    <div><span>Épuisé</span><strong>{emptyProducts.length}</strong><i><b style={{ width: activeProducts.length ? (emptyProducts.length / activeProducts.length * 100) + "%" : "0%" }} /></i></div>
                  </div>
                </section>
                <section className="inventory-subpanel">
                  <div className="inventory-subpanel-heading"><h3>À surveiller</h3><button type="button" className="text-button" onClick={() => setActiveTab("alerts")}>Voir les alertes</button></div>
                  {emptyProducts.length + lowStockProducts.length ? (
                    <div className="inventory-alert-preview">
                      {[...emptyProducts, ...lowStockProducts].slice(0, 4).map(product => {
                        const state = stockState(product);
                        return <div key={product.id}><span className={"inventory-state inventory-state-" + state.tone}>{state.label}</span><strong>{product.name}</strong><small>{product.stock} restant(s) · seuil {product.low_stock_threshold ?? 0}</small></div>;
                      })}
                    </div>
                  ) : <p className="inventory-success-note">Aucune alerte de stock pour les produits actifs.</p>}
                </section>
              </div>
              <div className="inventory-shortcuts">
                <button type="button" onClick={() => setActiveTab("products")}>Consulter les produits</button>
                <button type="button" onClick={() => setActiveTab("movements")}>Voir les mouvements récents</button>
                <button type="button" onClick={() => setActiveTab("adjust")}>Enregistrer un ajustement</button>
              </div>
            </div>
          )}

          {activeTab === "products" && (
            <div className="inventory-panel-body">
              <div className="inventory-toolbar">
                <label>Rechercher un produit<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom ou référence SKU" /></label>
                <label>Afficher<select value={productFilter} onChange={event => setProductFilter(event.target.value)}><option value="all">Tous les produits</option><option value="active">Actifs</option><option value="inactive">Désactivés</option></select></label>
              </div>
              {thresholdNotice && <p className={thresholdNoticeError ? "inventory-error-note" : "inventory-success-note"} role={thresholdNoticeError ? "alert" : "status"}>{thresholdNotice}</p>}
              <div className="inventory-product-list">
                {visibleProducts.map(product => {
                  const state = stockState(product);
                  return (
                    <article className="inventory-product-row" key={product.id}>
                      <div className="inventory-product-identity"><strong>{product.name}</strong><small>{product.sku || "Sans référence"}</small></div>
                      <span className={"inventory-state inventory-state-" + state.tone}>{state.label}</span>
                      <strong className="inventory-stock-count">{product.stock} en stock</strong>
                      <span className={product.is_active ? "inventory-activation is-on" : "inventory-activation"}>{product.is_active ? "Actif" : "Désactivé"}</span>
                      <label className="inventory-threshold-control">Seuil d’alerte
                        <input aria-label={"Seuil d'alerte de " + product.name} type="number" min="0" max="1000000" step="1" value={thresholdValues[product.id] ?? String(product.low_stock_threshold ?? 0)} onChange={event => setThresholdValues(current => ({ ...current, [product.id]: event.target.value }))} />
                      </label>
                      <button type="button" className="text-button" disabled={savingThresholdFor === product.id || Number(thresholdValues[product.id]) === Number(product.low_stock_threshold ?? 0)} onClick={() => saveThreshold(product)}>{savingThresholdFor === product.id ? "Enregistrement…" : "Enregistrer"}</button>
                      {product.is_active && <button type="button" className="text-button" onClick={() => { setSelectedProductId(product.id); setFormError(""); setActiveTab("adjust"); }}>Ajuster le stock</button>}
                    </article>
                  );
                })}
                {!visibleProducts.length && <p className="inventory-no-results">Aucun produit ne correspond à cette recherche.</p>}
              </div>
              <p className="inventory-footnote">Les seuils d’alerte sont configurables ici. Les informations commerciales et la publication des fiches restent séparées du travail d’inventaire.</p>
            </div>
          )}

          {activeTab === "alerts" && (
            <div className="inventory-panel-body">
              <div className="inventory-subpanel-heading inventory-alert-heading"><div><h3>Produits nécessitant une attention</h3><p>Les alertes sont calculées à partir du seuil défini pour chaque produit.</p></div><span>{emptyProducts.length + lowStockProducts.length} alerte(s)</span></div>
              {[...emptyProducts, ...lowStockProducts].length ? (
                <div className="inventory-product-list">
                  {[...emptyProducts, ...lowStockProducts].map(product => {
                    const state = stockState(product);
                    return <article className="inventory-product-row" key={product.id}>
                      <div className="inventory-product-identity"><strong>{product.name}</strong><small>{product.sku || "Sans référence"}</small></div>
                      <span className={"inventory-state inventory-state-" + state.tone}>{state.label}</span>
                      <strong className="inventory-stock-count">{product.stock} restant(s)</strong>
                      <small>Seuil : {product.low_stock_threshold ?? 0}</small>
                      <button type="button" className="text-button" onClick={() => { setSelectedProductId(product.id); setFormError(""); setActiveTab("adjust"); }}>Réapprovisionner</button>
                    </article>;
                  })}
                </div>
              ) : <div className="inventory-success-note">Aucune alerte. Tous les produits actifs sont au-dessus de leur seuil de stock.</div>}
            </div>
          )}

          {activeTab === "movements" && (
            <div className="inventory-panel-body">
              <div className="inventory-toolbar">
                <label>Filtrer l'historique<input type="search" value={movementSearch} onChange={event => setMovementSearch(event.target.value)} placeholder="Produit, référence, motif ou membre" /></label>
                <button type="button" className="text-button" onClick={loadMovements} disabled={movementLoading}>{movementLoading ? "Actualisation…" : "Actualiser l'historique"}</button>
              </div>
              {movementError && <p className="inventory-error-note" role="alert">{movementError}</p>}
              {movementLoading ? <p className="inventory-no-results">Chargement des mouvements…</p> : visibleMovements.length ? (
                <div className="inventory-movement-list">
                  {visibleMovements.map(item => (
                    <article className="inventory-movement-row" key={item.id}>
                      <div className="inventory-movement-main"><strong>{item.product_name}</strong><small>{item.sku || "Sans référence"} · {movementLabels[item.movement_type] || item.movement_type}</small><span>{item.note || "Aucun motif renseigné"}</span></div>
                      <strong className={Number(item.quantity_delta) >= 0 ? "inventory-delta is-positive" : "inventory-delta is-negative"}>{Number(item.quantity_delta) > 0 ? "+" : ""}{item.quantity_delta}</strong>
                      <div className="inventory-movement-meta"><small>{item.actor_name || "Équipe"}</small><small>{dateLabel(item.created_at)}</small></div>
                    </article>
                  ))}
                </div>
              ) : !movementError && <p className="inventory-no-results">Aucun mouvement enregistré pour le moment.</p>}
              <p className="inventory-footnote">L'historique présente les 100 mouvements les plus récents et conserve les motifs enregistrés.</p>
            </div>
          )}

          {activeTab === "adjust" && (
            <div className="inventory-panel-body inventory-adjust-panel">
              <div className="inventory-subpanel-heading"><div><h3>Enregistrer un mouvement de stock</h3><p>Chaque ajustement est inscrit dans l'historique avec son motif.</p></div></div>
              <form className="inventory-adjust-form" onSubmit={submitAdjustment}>
                <label>Produit<select value={selectedProductId} onChange={event => setSelectedProductId(event.target.value)} required><option value="">Choisir un produit</option>{products.filter(product => product.is_active).map(product => <option key={product.id} value={product.id}>{product.name} · {product.stock} en stock</option>)}</select></label>
                {selectedProduct && <div className="inventory-adjust-current"><span>Stock actuel<strong>{selectedProduct.stock}</strong></span><span>Après mouvement<strong className={nextStock < 0 ? "is-negative" : ""}>{Number.isFinite(nextStock) ? nextStock : "—"}</strong></span><small>Utilisez une quantité positive pour ajouter et négative pour retirer.</small></div>}
                <label>Variation de quantité<input type="number" step="1" value={delta} onChange={event => setDelta(event.target.value)} placeholder="Ex. 12 ou -3" required /></label>
                <label>Motif de l'ajustement<textarea value={reason} onChange={event => setReason(event.target.value)} rows={3} maxLength={300} placeholder="Ex. comptage physique, réception fournisseur, correction après vérification…" required /></label>
                {formError && <p className="inventory-error-note" role="alert">{formError}</p>}
                <div className="inventory-form-actions"><button type="button" className="text-button" onClick={() => { setDelta(""); setReason(""); setFormError(""); }}>Effacer</button><button type="submit" className="account-submit" disabled={busy || !selectedProduct || !delta || Number(delta) === 0 || nextStock < 0}>{busy ? "Enregistrement…" : "Enregistrer le mouvement"}</button></div>
              </form>
            </div>
          )}
        </>
      )}
    </section>
  );
}
