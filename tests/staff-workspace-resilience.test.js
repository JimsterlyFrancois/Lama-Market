import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM sales dashboard reads do not mutate stock reservations", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const getAdminDashboard");
  const end = commerce.indexOf("export const adminCreateProduct", start);
  assert.ok(start >= 0 && end > start);
  const dashboard = commerce.slice(start, end);

  assert.doesNotMatch(dashboard, /releaseExpiredStockReservations/);
  assert.match(dashboard, /sectionErrors/);
  assert.match(dashboard, /mapWithConcurrency\(requests/);
  assert.match(commerce, /export const adminReleaseExpiredReservations/);
});

test("dashboard query failures are isolated and safe empty values are returned with an error marker", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const getAdminDashboard");
  const end = commerce.indexOf("export const adminCreateProduct", start);
  const dashboard = commerce.slice(start, end);

  for (const key of ["stats", "orders", "lowStock", "couriers", "products"]) {
    assert.match(dashboard, new RegExp("\\[\"" + key + "\""));
  }
  assert.match(dashboard, /sectionErrors: results\.filter/);
  assert.match(dashboard, /sections\.orders\.value \|\| \[\]/);
  assert.match(dashboard, /sections\.lowStock\.value \|\| \[\]/);
});

test("staff workspace keeps independent orders, stock and payment sections available", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const getStaffWorkspace");
  const end = commerce.indexOf("export const adminListStaff", start);
  assert.ok(start >= 0 && end > start);
  const workspace = commerce.slice(start, end);

  assert.match(workspace, /const results = await mapWithConcurrency\(requests/);
  assert.match(workspace, /sectionErrors/);
  assert.match(workspace, /orders: sections\.orders\.value/);
  assert.match(workspace, /products: sections\.products\.value/);
  assert.match(workspace, /payments: sections\.payments\.value/);
  assert.ok(workspace.includes("cashQueue: sections.cashQueue.value"));
  assert.ok(workspace.includes('["cashQueue", canSeePayments ?'));
});


test("sales reports isolate failures and never show missing sales metrics as zero", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");
  const start = commerce.indexOf("export const getAdminReports");
  const end = commerce.indexOf("export const adminCreateCourier", start);
  assert.ok(start >= 0 && end > start);
  const reports = commerce.slice(start, end);

  assert.match(reports, /mapWithConcurrency\(requests/);
  assert.match(reports, /sectionErrors/);
  assert.match(reports, /summary:sections\.summary\.value/);
  assert.match(admin, /reports\.sectionErrors\?\.includes\("summary"\)\?"—"/);
  assert.match(admin, /disabled=\{!reports\|\|reports\.sectionErrors\?\.includes\("daily"\)\}/);
});

test("admin, sales staff and couriers can retry without losing already loaded data", async () => {
  const admin = await read("../src/routes/admin.jsx");
  const staff = await read("../src/routes/equipe.jsx");
  const courier = await read("../src/routes/livreur.jsx");

  assert.match(admin, /mapWithConcurrency\(requests/);
  assert.match(admin, /retryTransientRequest\(run\)/);
  assert.match(admin, /Réessayer/);
  assert.match(admin, /sectionErrors\?\.includes\("orders"\)/);

  assert.match(staff, /loadRequestRef/);
  assert.match(staff, /retryTransientRequest/);
  assert.match(staff, /Réessayer/);
  assert.match(staff, /setNotice\(workspace\s*\?/);

  assert.match(courier, /loadRequestRef/);
  assert.match(courier, /retryTransientRequest/);
  assert.match(courier, /setLoadMessage/);
  assert.match(courier, /setGpsMessage/);
  assert.match(courier, /setActionMessage/);
  assert.match(courier, /Réessayer/);
  assert.doesNotMatch(courier, /setMessage\(/);
});


test("staff receive only the workspaces assigned by their active role", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const team = await read("../src/routes/equipe.jsx");
  const nav = await read("../src/components/staff/StaffNav.jsx");

  const start = commerce.indexOf("export const getStaffWorkspace");
  const end = commerce.indexOf("export const adminListStaff", start);
  const workspace = commerce.slice(start, end);
  assert.match(workspace, /const capabilities = \{/);
  assert.match(workspace, /orders: canSeeOrders/);
  assert.match(workspace, /const canPrepareOrders = \["admin","manager","fulfillment"\]\.includes\(staff\.staffRole\)/);
  assert.match(workspace, /payments: canSeePayments/);
  assert.match(workspace, /inventory: canSeeProducts/);
  assert.match(workspace, /catalog: staff\.staffRole === "catalog_editor"/);
  assert.match(workspace, /capabilities,/);
  assert.match(team, /capabilities\.orders === true/);
  assert.match(team, /capabilities\.inventory === true/);
  assert.match(team, /capabilities\.payments === true/);
  assert.match(nav, /roles: \["admin", "manager", "cashier", "fulfillment"\]/);
  assert.match(team, /<Link to="\/admin">Administration<\/Link>/);
  assert.doesNotMatch(nav, /\/equipe\/commandes|\/equipe\/produits|\/equipe\/personnel/);
});

test("the order workspace provides a searchable preparation board by order status", async () => {
  const team = await read("../src/routes/equipe.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(team, /Tableau de préparation des commandes/);
  assert.match(team, /orderSearch/);
  assert.match(team, /orderStages\.map/);
  assert.match(team, /status: "confirmed"/);
  assert.match(team, /status: "preparing"/);
  assert.match(team, /status: "ready_for_delivery"/);
  assert.match(team, /Commencer la préparation/);
  assert.match(team, /Marquer prête/);
  assert.match(css, /\.staff-order-board/);
  assert.match(css, /@media \(max-width: 620px\)[\s\S]*?\.staff-order-board/);
});


test("a revoked staff member loses the cached workspace and returns to their current access destination", async () => {
  const team = await read("../src/routes/equipe.jsx");

  assert.ok(team.includes("if (error?.status === 403)"));
  assert.ok(team.includes("setWorkspace(null)"));
  assert.ok(team.includes("getMyAccessContext"));
  assert.ok(team.includes("window.location.assign(access.destination || \"/\")"));
  assert.ok(team.includes("window.location.assign(\"/\")"));
});
