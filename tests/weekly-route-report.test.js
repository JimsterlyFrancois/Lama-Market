import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("weekly PDF reports preserve admin-only, append-only courier route history", async () => {
  const migration = await read("../database/migrations/202612010002_delivery_route_history_and_reports.sql");
  const commerce = await read("../src/lib/commerce.js");
  const reportService = await read("../src/lib/weekly-route-report.server.js");
  const admin = await read("../src/routes/admin.jsx");
  const courier = await read("../src/routes/livreur.jsx");
  const cron = await read("../src/routes/api/cron/weekly-delivery-routes.js");
  const vercel = JSON.parse(await read("../vercel.json"));
  const packageJson = JSON.parse(await read("../package.json"));

  assert.match(migration, /create table if not exists public\.delivery_route_points/);
  assert.match(migration, /record_hash char\(64\)/);
  assert.match(migration, /before update or delete/);
  assert.match(migration, /weekly_delivery_route_reports/);
  assert.match(commerce, /appendDeliveryRoutePoint/);
  assert.match(commerce, /requireRole\(data\.token,\["courier"\]\)/);
  assert.match(commerce, /requireRole\(data\.token,\["admin"\]\)/);
  assert.match(commerce, /adminListWeeklyRouteReports/);
  assert.match(commerce, /adminGetWeeklyRouteReportDownloadUrl/);
  assert.match(reportService, /createHash\("sha256"\)/);
  assert.match(reportService, /America\/Port-au-Prince/);
  assert.match(reportService, /attachments:/);
  assert.match(reportService, /delivery_events/);
  assert.match(cron, /CRON_SECRET/);
  assert.match(cron, /Bearer /);
  assert.ok(vercel.crons.some((item) =>
    item.path === "/api/cron/weekly-delivery-routes" && item.schedule === "0 13 * * 5"
  ));
  assert.equal(packageJson.dependencies.pdfkit, "0.21.0");
  assert.match(admin, /Rapports GPS hebdomadaires/);
  assert.match(admin, /Télécharger le PDF/);
  assert.match(courier, /positions horodatées sont archivées/);
  assert.doesNotMatch(courier, /supprimée à sa clôture/);
});

test("customers never receive the GPS route history or weekly report controls", async () => {
  const orders = await read("../src/routes/commandes.jsx");
  const commerce = await read("../src/lib/commerce.js");
  assert.doesNotMatch(orders, /delivery_route_points|weekly_delivery_route_reports|adminListWeeklyRouteReports/);
  assert.match(commerce, /adminListWeeklyRouteReports = createServerFn/);
  assert.match(commerce, /adminGetWeeklyRouteReportDownloadUrl = createServerFn/);
});
