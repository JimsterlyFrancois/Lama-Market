import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("staff workspace returns only role-appropriate order and payment data", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const getStaffWorkspace");
  const end = commerce.indexOf("async function revokeStaffSessions", start);
  assert.ok(start >= 0 && end > start);
  const workspace = commerce.slice(start, end);

  assert.ok(workspace.includes('const canPrepareOrders = ["admin","manager","fulfillment"].includes(staff.staffRole)'));
  assert.ok(workspace.includes('const orderDetails = canPrepareOrders ? ",o.address_snapshot,o.customer_note" : ""'));
  assert.match(workspace, /p.order_id,p.method,p.amount,p.status,p.external_reference,p.paid_at/);
  assert.match(workspace, /o.payment_status,o.status order_status,o.delivery_status/);
  assert.match(workspace, /limit 100/);
  const queueStart = workspace.indexOf('["cashQueue"');
  const queueEnd = workspace.indexOf('["profile"', queueStart);
  assert.ok(queueStart >= 0 && queueEnd > queueStart);
  const cashQueue = workspace.slice(queueStart, queueEnd);
  assert.ok(cashQueue.includes("p.method='cash_on_delivery'"));
  assert.ok(cashQueue.includes("p.status='pending'"));
  assert.ok(cashQueue.includes("o.payment_status='cash_due'"));
  assert.ok(cashQueue.includes("order by p.created_at asc"));
  assert.ok(!cashQueue.includes("limit "));
  assert.ok(workspace.includes("cashQueue: sections.cashQueue.value"));
  assert.match(workspace, /capabilities/);
});

test("cash collection is restricted, idempotent by row locking, and audited", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const staffCollectCashPayment");
  const end = commerce.indexOf("export const getMyAccessContext", start);
  assert.ok(start >= 0 && end > start);
  const api = commerce.slice(start, end);

  assert.ok(api.includes('requireStoreStaff(data.token, ["admin","manager","cashier"])'));
  assert.match(api, /for update of p,o/);
  assert.match(api, /payment.method !== "cash_on_delivery"/);
  assert.match(api, /payment.status !== "pending"/);
  assert.match(api, /payment.payment_status !== "cash_due"/);
  assert.ok(api.includes('!["unassigned","assigned","preparing"].includes(payment.delivery_status)'));
  assert.ok(api.includes("set status='cash_collected',paid_at=now()"));
  assert.match(api, /'cash_payment_collected','payment'/);
  assert.ok(api.includes('await client.query("commit")'));
});

test("stock threshold settings are available only to stock-capable staff and audited", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const staffUpdateStockThreshold");
  const end = commerce.indexOf("export const staffCollectCashPayment", start);
  assert.ok(start >= 0 && end > start);
  const api = commerce.slice(start, end);

  assert.ok(api.includes('requireStoreStaff(data.token, ["admin","manager","inventory"])'));
  assert.ok(api.includes("Number.isSafeInteger(threshold)"));
  assert.match(api, /low_stock_threshold=$2/);
  assert.match(api, /'stock_alert_threshold_updated','product'/);
});

test("catalog editor can update commercial fields but cannot change inventory quantities", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const component = await read("../src/components/staff/CatalogWorkspace.jsx");
  const start = commerce.indexOf("export const updateCatalogPublishedProduct");
  const end = commerce.indexOf("export const saveCatalogProductDraft", start);
  assert.ok(start >= 0 && end > start);
  const api = commerce.slice(start, end);

  assert.ok(api.includes('requireStoreStaff(data.token, ["catalog_editor"])'));
  assert.ok(api.includes("update public.products set name=$2,description=$3,category=$4,price=$5,old_price=$6,is_active=$7"));
  assert.doesNotMatch(api, /set stock=|low_stock_threshold/);
  assert.match(api, /catalog_product_updated/);
  assert.ok(api.includes("importOpenverseProductImage({ imageId })"));
  assert.ok(api.includes("source_url,creator_name,license,license_url"));
  assert.ok(api.includes("catalog_product_image_updated"));
  assert.ok(api.includes('requireStoreStaff(data.token, ["catalog_editor"])'));
  assert.match(component, /Catalogue publié/);
  assert.match(component, /updateCatalogPublishedProduct/);
  assert.ok(component.includes("imageId:editImage?.imageId||null"));
  assert.match(component, /Brouillons/);
  assert.doesNotMatch(component, /Stock initial</);
  assert.match(component, /L'équipe d'inventaire gère les quantités/);
});

test("catalog publication starts with zero stock and leaves stock thresholds to inventory", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const publishCatalogProductDraft");
  const end = commerce.indexOf("export const staffUpdateOrderStatus", start);
  assert.ok(start >= 0 && end > start);
  const publish = commerce.slice(start, end);

  assert.match(publish, /const stock = 0/);
  assert.match(publish, /low_stock_threshold/);
  assert.ok(publish.includes("stock, imageUrl, clean(payload.sku, 80) || null, 5,"));
});

test("inventory dashboard exposes an audited threshold control and avoids prompt-based adjustments", async () => {
  const component = await read("../src/components/staff/InventoryWorkspace.jsx");
  const route = await read("../src/routes/equipe.jsx");

  assert.match(component, /Seuil d’alerte/);
  assert.match(component, /onSaveThreshold/);
  assert.match(component, /Seuil d'alerte enregistré/);
  assert.ok(route.includes("onSaveThreshold={(productId, threshold) => act(staffUpdateStockThreshold"));
  assert.match(route, /<InventoryWorkspace/);
  assert.doesNotMatch(route, /window.prompt/);
});

test("cashier workspace records only eligible cash collection and provides operational tabs", async () => {
  const component = await read("../src/components/staff/CashierWorkspace.jsx");
  const route = await read("../src/routes/equipe.jsx");

  assert.match(component, /Vue générale/);
  assert.match(component, /À encaisser/);
  assert.match(component, /Historique/);
  assert.match(component, /function canCollect/);
  assert.match(component, /status === "pending"/);
  assert.ok(component.includes("onCollect?.(payment.id)"));
  assert.match(component, /window.confirm/);
  assert.match(route, /<CashierWorkspace/);
  assert.match(route, /staffCollectCashPayment/);
  assert.ok(route.includes("cashQueue={workspace.cashQueue}"));
  assert.match(component, /cashQueue = \[\]/);
});

test("fulfillment workspace displays operational delivery details and records internal preparation notes", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const route = await read("../src/routes/equipe.jsx");

  assert.match(commerce, /o.address_snapshot,o.customer_note/);
  assert.match(route, /staff-order-operational-info/);
  assert.match(route, /staff-order-internal-note/);
  assert.ok(route.includes("staffUpdateOrderStatus, { orderId, status, note }"));
  assert.ok(route.includes("advanceOrder(order.id, stage.next)"));
});

test("courier workspace filters missions without removing GPS and proof-of-delivery workflows", async () => {
  const courier = await read("../src/routes/livreur.jsx");

  assert.match(courier, /courier-workspace-filters/);
  assert.ok(courier.includes('activeFilter==="open"'));
  assert.ok(courier.includes('activeFilter==="transit"'));
  assert.ok(courier.includes('activeFilter==="completed"'));
  assert.ok(courier.includes('activeFilter==="all"'));
  assert.match(courier, /navigator.geolocation.watchPosition/);
  assert.match(courier, /getDeliveryProofUploadUrl/);
  assert.match(courier, /cashCollected:cash/);
});

test("staff navigation points to real staff sections and does not duplicate team administration", async () => {
  const nav = await read("../src/components/staff/StaffNav.jsx");
  const route = await read("../src/routes/equipe.jsx");
  const catalog = await read("../src/components/staff/CatalogWorkspace.jsx");
  const cashier = await read("../src/components/staff/CashierWorkspace.jsx");
  assert.match(nav, /staff-orders/);
  assert.match(nav, /staff-stock/);
  assert.match(nav, /staff-payments/);
  assert.match(nav, /staff-catalog/);
  assert.doesNotMatch(nav, /staff-team/);
  assert.match(route, /id="staff-orders"/);
  assert.match(route, /id="staff-stock"/);
  assert.match(route, /id="staff-payments"/);
  assert.ok(route.includes('role !== "cashier" && role !== "manager" && <section id="staff-payments"'));
  assert.equal((route + cashier).split('id="staff-payments"').length - 1, 2);
  assert.match(catalog, /id="staff-catalog"/);
});
