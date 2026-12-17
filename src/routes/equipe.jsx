import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { getAccessToken } from "../lib/auth-client";
import { useRealtimeSync } from "../lib/useRealtimeSync";
import { retryTransientRequest } from "../lib/resilient-load";
import StaffNav from "../components/staff/StaffNav";
import CatalogWorkspace from "../components/staff/CatalogWorkspace";
import InventoryWorkspace from "../components/staff/InventoryWorkspace";
import CashierWorkspace from "../components/staff/CashierWorkspace";
import {
  getStaffWorkspace, getMyAccessContext,
  staffUpdateOrderStatus, staffAdjustStock, staffUpdateStockThreshold, staffCollectCashPayment,
} from "../lib/commerce";

export const Route = createFileRoute("/equipe")({ component: StaffPage });

const roleLabels = {
  admin: "Administration",
  manager: "Responsable de boutique",
  cashier: "Caisse et commandes",
  inventory: "Stock et inventaire",
  fulfillment: "Préparation des commandes",
  catalog_editor: "Publication des produits",
};
const statusLabels = {
  confirmed: "Confirmée",
  preparing: "En préparation",
  ready_for_delivery: "Prête pour livraison",
  assigned: "Livreur affecté",
  in_transit: "En livraison",
  delivered: "Livrée",
  cash_due: "À encaisser",
  cash_collected: "Encaissé",
  paid: "Payé",
  pending: "En attente",
};

function StaffPage() {
  const [workspace, setWorkspace] = useState(null);
  const [notice, setNotice] = useState("Chargement de votre espace...");
  const [loadWarning, setLoadWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadRequestRef = useRef(null);
  const loadQueuedRef = useRef(false);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderNotes, setOrderNotes] = useState({});

  async function load() {
    if (loadRequestRef.current) {
      loadQueuedRef.current = true;
      return loadRequestRef.current;
    }

    const request = (async () => {
      try {
        const token = await retryTransientRequest(() => getAccessToken());
        const data = await retryTransientRequest(() => getStaffWorkspace({ data: { token } }));
        const sectionErrors = data.sectionErrors || [];
        setWorkspace(previous => ({
          ...data,
          profile: sectionErrors.includes("profile") ? previous?.profile ?? data.profile : data.profile,
          orders: sectionErrors.includes("orders") ? previous?.orders ?? data.orders : data.orders,
          products: sectionErrors.includes("products") ? previous?.products ?? data.products : data.products,
          payments: sectionErrors.includes("payments") ? previous?.payments ?? data.payments : data.payments,
        }));

        if (sectionErrors.length) {
          const labels = {
            orders: "commandes",
            products: "stocks et produits",
            payments: "paiements",
            profile: "profil de l'employé",
          };
          const sections = sectionErrors.map(key => labels[key] || key);
          setNotice("Certaines informations sont temporairement indisponibles (" + sections.join(", ") + "). Les dernières données déjà chargées restent visibles. Réessayez l'actualisation.");
          setLoadWarning(true);
          return false;
        } else {
          setNotice("");
          setLoadWarning(false);
          return true;
        }
      } catch (error) {
        if (error?.status === 403) {
          setWorkspace(null);
          setLoadWarning(false);
          setNotice("Votre autorisation d’équipe n’est plus active. Ouverture de votre espace personnel.");
          try {
            const token = await getAccessToken();
            const access = await getMyAccessContext({ data: { token } });
            window.location.assign(access.destination || "/");
          } catch {
            window.location.assign("/");
          }
          return false;
        }
        setNotice(workspace
          ? "La connexion a échoué pendant l'actualisation. Les informations déjà affichées restent disponibles."
          : "Votre espace de travail ne répond pas pour le moment. Vos comptes et vos données restent inchangés. Réessayez sans vous déconnecter.");
        setLoadWarning(true);
        return false;
      }
    })();

    loadRequestRef.current = request;
    try {
      return await request;
    } finally {
      if (loadRequestRef.current === request) loadRequestRef.current = null;
      if (loadQueuedRef.current) {
        loadQueuedRef.current = false;
        setTimeout(() => void load(), 400);
      }
    }
  }
  useEffect(() => { load(); }, []);
  useRealtimeSync(load);

  async function act(fn, payload) {
    setBusy(true);
    setNotice("");
    try {
      const token = await getAccessToken();
      await fn({ data: { token, ...payload } });
      const refreshed = await load();
      setNotice(refreshed ? "Mise à jour enregistrée." : "Opération enregistrée. L’actualisation est temporairement indisponible ; réessayez.");
      return true;
    } catch (error) {
      setNotice(error.message || "Opération impossible.");
      return false;
    } finally { setBusy(false); }
  }

  const role = workspace?.staffRole;
  const capabilities = workspace?.capabilities || {};
  const canHandleOrders = capabilities.orders === true;
  const canAdvanceOrders = capabilities.orderPreparation === true;
  const canSeePayments = capabilities.payments === true;
  const canHandleStock = capabilities.inventory === true;
  const filteredOrders = (workspace?.orders || []).filter(order => {
    const query = orderSearch.trim().toLowerCase();
    if (!query) return true;
    return String(order.order_number || "").toLowerCase().includes(query) ||
      (order.items || []).some(item => String(item.name || "").toLowerCase().includes(query));
  });
  async function advanceOrder(orderId, status) {
    const note = String(orderNotes[orderId] || "").trim();
    const saved = await act(staffUpdateOrderStatus, { orderId, status, note });
    if (saved) setOrderNotes(current => ({ ...current, [orderId]: "" }));
  }

  const orderStages = canAdvanceOrders
    ? [
        { status: "confirmed", title: "À préparer", description: "Commandes reçues", action: "Commencer la préparation", next: "preparing", doneLabel: "En attente de préparation" },
        { status: "preparing", title: "En préparation", description: "Commandes en cours", action: "Marquer prête", next: "ready_for_delivery", doneLabel: "Préparation en cours" },
        { status: "ready_for_delivery", title: "Prêtes à remettre", description: "En attente du livreur", action: null, next: null, doneLabel: "En attente du livreur" },
        { status: "other", title: "Autres statuts", description: "Commandes à suivre", action: null, next: null, doneLabel: "Suivi administratif" },
      ]
    : [{ status: "all", title: "Commandes actives", description: "Suivi du service client", action: null, next: null, doneLabel: "Consultation uniquement" }];

  return (
    <main className="commerce-page staff-page">
      <header className="commerce-header">
        <Link to="/">← Boutique</Link>
        <strong className="commerce-brand"><img src="/images/lama-market-logo.svg" alt="" aria-hidden="true" />Équipe Lama Market</strong>
        {role === "admin" && <Link to="/admin">Administration</Link>}
        <Link to="/compte">Mon compte</Link>
      </header>
      <div className="commerce-container">
        <div className="commerce-title">
          <span>ESPACE DE TRAVAIL</span>
          <h1>Bonjour{workspace?.profile?.display_name ? ", " + workspace.profile.display_name : ""}</h1>
          <p>{roleLabels[role] || "Espace réservé au personnel"} · Les tâches affichées dépendent de vos autorisations.</p>
        </div>
        {notice && <div className="form-message admin-notice" role="status"><span>{notice}</span>{loadWarning && <button type="button" className="text-button" onClick={() => void load()}>Réessayer</button>}</div>}
        {workspace && <StaffNav access={{level: role}} />}
        {workspace && <>
          {role !== "catalog_editor" && <div className="admin-stat-grid">
            {canHandleOrders && <Stat label="Commandes actives" value={workspace.sectionErrors?.includes("orders") ? "—" : workspace.orders.length} />}
            {canAdvanceOrders && <Stat label="À préparer" value={workspace.sectionErrors?.includes("orders") ? "—" : workspace.orders.filter(order => order.status === "confirmed").length} />}
            {canHandleStock && <Stat label="Produits suivis" value={workspace.sectionErrors?.includes("products") ? "—" : workspace.products.length} />}
            {canHandleStock && <Stat label="Alertes de stock" value={workspace.sectionErrors?.includes("products") ? "—" : workspace.products.filter(product => product.is_active && product.stock <= product.low_stock_threshold).length} />}
            {canSeePayments && <Stat label="Paiements récents" value={workspace.sectionErrors?.includes("payments") ? "—" : workspace.payments.length} />}
          </div>}

          {role === "catalog_editor" && <CatalogWorkspace />}


          {canHandleOrders && <section id="staff-orders" className="commerce-panel staff-section">
            <div className="staff-section-heading">
              <div>
                <span className="section-kicker">{canAdvanceOrders ? "ATELIER DE PRÉPARATION" : "SERVICE CLIENT"}</span>
                <h2>{canAdvanceOrders ? "Tableau de préparation des commandes" : "Suivi des commandes"}</h2>
                <p>{canAdvanceOrders ? "Traitez les commandes dans leur ordre d’arrivée et faites avancer chaque étape." : "Consultez l’état des commandes et les informations utiles au service client."}</p>
              </div>
              <span className="staff-count">{workspace.sectionErrors?.includes("orders") ? "—" : workspace.orders.length}</span>
            </div>
            <div className="staff-order-toolbar">
              <label className="staff-order-search">
                <span>Rechercher</span>
                <input type="search" value={orderSearch} onChange={event => setOrderSearch(event.target.value)} placeholder="Numéro de commande ou produit" aria-label="Rechercher une commande ou un produit"/>
              </label>
              <small>Les commandes les plus anciennes apparaissent en premier.</small>
            </div>
            {workspace.sectionErrors?.includes("orders") ? (
              <p className="muted-note">Les commandes ne peuvent pas être actualisées pour le moment. N’interprétez pas cette liste comme vide ; réessayez.</p>
            ) : (
              <div className="staff-order-board">
                {orderStages.map(stage => {
                  const stageOrders = stage.status === "all"
                    ? filteredOrders
                    : stage.status === "other"
                      ? filteredOrders.filter(order => !["confirmed", "preparing", "ready_for_delivery"].includes(order.status))
                      : filteredOrders.filter(order => order.status === stage.status);
                  return (
                    <section className="staff-order-column" key={stage.status} aria-label={stage.title}>
                      <div className="staff-order-column-heading">
                        <div><strong>{stage.title}</strong><small>{stage.description}</small></div>
                        <span>{stageOrders.length}</span>
                      </div>
                      <div className="staff-order-column-list">
                        {stageOrders.map(order => (
                          <article className="staff-order-board-card" key={order.id}>
                            <div className="staff-order-board-card-top">
                              <strong>{order.order_number}</strong>
                              <small>{new Date(order.created_at).toLocaleString("fr-FR")}</small>
                            </div>
                            <div className="staff-order-board-items">
                              {(order.items || []).map((item, index) => <div key={index}><span>{item.name}</span><strong>× {item.quantity}</strong></div>)}
                            </div>
                            <div className="staff-order-board-meta">
                              <span>Paiement : {statusLabels[order.payment_status] || order.payment_status}</span>
                              <span>Livraison : {statusLabels[order.delivery_status] || order.delivery_status}</span>
                            </div>
                            {canAdvanceOrders && order.address_snapshot && <div className="staff-order-operational-info">
                              <strong>Préparation et remise</strong>
                              <span>{[order.address_snapshot.recipientName, order.address_snapshot.phone].filter(Boolean).join(" · ")}</span>
                              <span>{[order.address_snapshot.addressLine, order.address_snapshot.area, order.address_snapshot.city].filter(Boolean).join(" · ")}</span>
                              {order.address_snapshot.instructions && <small>Consigne : {order.address_snapshot.instructions}</small>}
                              {order.customer_note && <small>Note du client : {order.customer_note}</small>}
                            </div>}
                            {stage.next && canAdvanceOrders && <label className="staff-order-internal-note">Note interne pour l’historique
                              <textarea rows={2} maxLength={300} value={orderNotes[order.id] || ""} onChange={event => setOrderNotes(current => ({ ...current, [order.id]: event.target.value }))} placeholder="Ex. article vérifié, colis complet..." />
                            </label>}
                            <div className="staff-order-board-card-bottom">
                              <strong>{Number(order.total).toLocaleString("fr-HT")} HTG</strong>
                              {stage.next && canAdvanceOrders
                                ? <button className="account-submit staff-action" disabled={busy} onClick={() => advanceOrder(order.id, stage.next)}>{stage.action}</button>
                                : <span className="staff-done">{stage.doneLabel || "Suivi de commande"}</span>}
                            </div>
                          </article>
                        ))}
                        {!stageOrders.length && <p className="staff-order-empty">Aucune commande à cette étape.</p>}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
            {!workspace.sectionErrors?.includes("orders") && !filteredOrders.length && workspace.orders.length > 0 && <p className="muted-note">Aucune commande ne correspond à cette recherche.</p>}
            {!workspace.sectionErrors?.includes("orders") && !workspace.orders.length && <p className="muted-note">Aucune commande active pour le moment.</p>}
          </section>}

          {canHandleStock && <InventoryWorkspace
            products={workspace.products}
            unavailable={workspace.sectionErrors?.includes("products")}
            busy={busy}
            onRefresh={load}
            onAdjust={(productId, delta, note) => act(staffAdjustStock, { productId, delta, note })}
            onSaveThreshold={(productId, threshold) => act(staffUpdateStockThreshold, { productId, threshold })}
          />}

          {(role === "cashier" || role === "manager") && <CashierWorkspace
            payments={workspace.payments}
            cashQueue={workspace.cashQueue}
            unavailable={workspace.sectionErrors?.includes("payments") || workspace.sectionErrors?.includes("cashQueue")}
            busy={busy}
            onRefresh={load}
            onCollect={paymentId => act(staffCollectCashPayment, { paymentId })}
          />}

          {canSeePayments && role !== "cashier" && role !== "manager" && <section id="staff-payments" className="commerce-panel staff-section">
            <div className="staff-section-heading"><div><span className="section-kicker">SUIVI FINANCIER</span><h2>Derniers paiements</h2></div></div>
            <div className="staff-payment-list">
              {workspace.payments.map(payment => <div className="staff-payment-row" key={payment.id}>
                <div><strong>{payment.order_number}</strong><small>{payment.method === "cash_on_delivery" ? "Paiement à la livraison" : payment.method}</small></div>
                <strong>{Number(payment.amount).toLocaleString("fr-HT")} HTG</strong>
                <span>{statusLabels[payment.status] || payment.status}</span>
              </div>)}
              {workspace.sectionErrors?.includes("payments") && <p className="muted-note">Les paiements ne peuvent pas être actualisés pour le moment. Réessayez.</p>}
              {!workspace.sectionErrors?.includes("payments") && !workspace.payments.length && <p className="muted-note">Aucun paiement enregistré.</p>}
            </div>
            <p className="muted-note">Les paiements mobiles ne sont pas encore activés. Un statut « payé » n'est affiché qu'après confirmation enregistrée côté serveur.</p>
          </section>}

        </>}
      </div>
    </main>
  );
}

function Stat({ label, value }) {
  return <div className="admin-stat"><small>{label}</small><strong>{value}</strong></div>;
}
