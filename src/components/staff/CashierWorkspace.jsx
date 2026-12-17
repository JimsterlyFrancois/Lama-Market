import { useMemo, useState } from "react";
import "./CashierWorkspace.css";

const money = new Intl.NumberFormat("fr-HT", {
  style: "currency",
  currency: "HTG",
  maximumFractionDigits: 2,
});

const paymentStatusLabels = {
  pending: "En attente",
  paid: "Payé en ligne",
  cash_collected: "Espèces encaissées",
  partially_refunded: "Partiellement remboursé",
  refunded: "Remboursé",
  failed: "Échec",
  cancelled: "Annulé",
};

const deliveryStatusLabels = {
  unassigned: "À affecter",
  assigned: "Livreur affecté",
  preparing: "En préparation",
  in_transit: "En livraison",
  delivered: "Livrée",
  returned: "Retournée",
  failed: "Échec",
};

function canCollect(payment) {
  return payment.method === "cash_on_delivery" &&
    payment.status === "pending" &&
    payment.payment_status === "cash_due" &&
    !["completed", "cancelled"].includes(payment.order_status) &&
    ["unassigned", "assigned", "preparing"].includes(payment.delivery_status);
}

function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date indisponible"
    : date.toLocaleString("fr-HT", { dateStyle: "medium", timeStyle: "short" });
}

export default function CashierWorkspace({
  payments = [],
  cashQueue = [],
  unavailable = false,
  busy = false,
  onRefresh,
  onCollect,
}) {
  const [activeTab, setActiveTab] = useState("overview");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");

  const pendingCash = useMemo(
    () => cashQueue.filter(canCollect),
    [cashQueue],
  );
  const collectedCash = useMemo(
    () => payments.filter(item => item.status === "cash_collected" || item.status === "paid"),
    [payments],
  );
  const pendingAmount = pendingCash.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const collectedAmount = collectedCash.reduce((sum, item) => sum + Number(item.amount || 0), 0);

  const visiblePayments = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("fr");
    const rows = activeTab === "pending"
      ? pendingCash
      : activeTab === "history"
        ? payments.filter(item => !canCollect(item))
        : payments;
    if (!query) return rows;
    return rows.filter(item =>
      String(item.order_number || "").toLocaleLowerCase("fr").includes(query) ||
      String(item.method || "").toLocaleLowerCase("fr").includes(query) ||
      String(paymentStatusLabels[item.status] || item.status || "").toLocaleLowerCase("fr").includes(query)
    );
  }, [activeTab, payments, pendingCash, search]);

  async function collect(payment) {
    const amount = money.format(Number(payment.amount || 0));
    const confirmed = window.confirm(
      "Confirmer que vous avez réellement reçu " + amount +
      " en espèces pour la commande " + payment.order_number + " ?\n\n" +
      "Cette opération sera enregistrée dans l'historique et ne pourra pas être répétée."
    );
    if (!confirmed) return;
    setNotice("");
    const saved = await onCollect?.(payment.id);
    if (saved) {
      setNotice("Encaissement enregistré pour la commande " + payment.order_number + ".");
      setActiveTab("history");
    }
  }

  return (
    <section id="staff-payments" className="commerce-panel staff-section cashier-workspace">
      <div className="staff-section-heading cashier-heading">
        <div>
          <span className="section-kicker">ESPACE DE CAISSE</span>
          <h2>Encaissements et suivi des paiements</h2>
          <p>Enregistrez uniquement les sommes effectivement reçues. Les remboursements et réglages financiers restent réservés à l'administration.</p>
        </div>
        <button type="button" className="text-button" disabled={busy} onClick={() => onRefresh?.()}>Actualiser</button>
      </div>

      <div className="cashier-tabs" role="tablist" aria-label="Sections de caisse">
        <button type="button" role="tab" aria-selected={activeTab === "overview"} className={activeTab === "overview" ? "is-active" : ""} onClick={() => setActiveTab("overview")}>Vue générale</button>
        <button type="button" role="tab" aria-selected={activeTab === "pending"} className={activeTab === "pending" ? "is-active" : ""} onClick={() => setActiveTab("pending")}>À encaisser <span>{pendingCash.length}</span></button>
        <button type="button" role="tab" aria-selected={activeTab === "history"} className={activeTab === "history" ? "is-active" : ""} onClick={() => setActiveTab("history")}>Historique</button>
      </div>

      {notice && <p className="cashier-notice" role="status">{notice}</p>}
      {unavailable ? (
        <p className="cashier-warning" role="alert">Les paiements ne sont pas disponibles pour le moment. Réessayez l'actualisation avant de traiter un encaissement.</p>
      ) : (
        <>
          {activeTab === "overview" && (
            <div className="cashier-overview">
              <div className="cashier-metrics">
                <article><small>Encaissements en attente</small><strong>{pendingCash.length}</strong><span>{money.format(pendingAmount)}</span></article>
                <article><small>Paiements déjà confirmés</small><strong>{collectedCash.length}</strong><span>{money.format(collectedAmount)}</span></article>
                <article><small>Transactions chargées</small><strong>{payments.length}</strong><span>Dernières opérations</span></article>
              </div>
              <div className="cashier-work-hints">
                <h3>Contrôle avant encaissement</h3>
                <p>Vérifiez la commande et le montant reçu avant de confirmer. Une commande déjà confiée au livreur et en cours de livraison doit être réglée par le circuit du livreur.</p>
                <button type="button" className="account-submit" onClick={() => setActiveTab("pending")} disabled={!pendingCash.length}>Afficher les encaissements à traiter</button>
              </div>
            </div>
          )}

          {activeTab !== "overview" && (
            <div className="cashier-payment-list">
              <label className="cashier-search">Rechercher une transaction
                <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Numéro de commande ou statut" />
              </label>
              {visiblePayments.map(payment => {
                const allowed = canCollect(payment);
                return (
                  <article className="cashier-payment-card" key={payment.id}>
                    <div className="cashier-payment-main">
                      <div><strong>{payment.order_number}</strong><small>{dateLabel(payment.created_at)}</small></div>
                      <strong className="cashier-amount">{money.format(Number(payment.amount || 0))}</strong>
                    </div>
                    <div className="cashier-payment-meta">
                      <span>Moyen : {payment.method === "cash_on_delivery" ? "Espèces" : payment.method || "Non précisé"}</span>
                      <span>Paiement : {paymentStatusLabels[payment.status] || payment.status}</span>
                      <span>Livraison : {deliveryStatusLabels[payment.delivery_status] || payment.delivery_status || "Non précisée"}</span>
                    </div>
                    {allowed ? (
                      <button type="button" className="account-submit cashier-collect" disabled={busy} onClick={() => collect(payment)}>Confirmer l'encaissement reçu</button>
                    ) : (
                      <span className="cashier-readonly">Consultation uniquement · aucune action de caisse disponible</span>
                    )}
                  </article>
                );
              })}
              {!visiblePayments.length && <p className="cashier-empty">{activeTab === "pending" ? "Aucun encaissement en attente." : "Aucune transaction correspondant à cette recherche."}</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
