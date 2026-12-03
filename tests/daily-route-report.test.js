import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("daily GPS summaries and individual delivery route PDFs are separate admin-only archives", async () => {
  const migration = await read("../database/migrations/202612010002_delivery_route_history_and_reports.sql");
  const commerce = await read("../src/lib/commerce.js");
  const reportService = await read("../src/lib/daily-route-report.server.js");
  const storage = await read("../src/lib/storage.server.js");
  const admin = await read("../src/routes/admin.jsx");
  const courier = await read("../src/routes/livreur.jsx");
  const cron = await read("../src/routes/api/cron/daily-delivery-routes.js");
  const vercel = JSON.parse(await read("../vercel.json"));
  const packageJson = JSON.parse(await read("../package.json"));

  assert.match(migration, /delivery_route_points/);
  assert.match(migration, /daily_delivery_route_reports/);
  assert.match(migration, /delivery_route_pdf_reports/);
  assert.match(migration, /unique references public\.deliveries\(id\)/);
  assert.match(migration, /before update or delete/);
  assert.match(commerce, /adminListDailyRouteReports/);
  assert.match(commerce, /adminGetDailyRouteReportDownloadUrl/);
  assert.match(commerce, /adminGetDeliveryRoutePdfDownloadUrl/);
  assert.match(commerce, /requireRole\(data\.token,\["admin"\]\)/);
  assert.match(reportService, /generateDailyDeliveryRouteReports/);
  assert.match(reportService, /renderDailySummaryPdf/);
  assert.match(reportService, /renderDeliveryRoutePdf/);
  assert.match(reportService, /route-reports\/daily/);
  assert.match(reportService, /route-reports\/deliveries/);
  assert.match(reportService, /America\/Port-au-Prince/);
  assert.match(reportService, /createHash\("sha256"\)/);
  assert.match(reportService, /attachments:/);
  assert.match(storage, /export async function storeRoutePdf/);
  assert.match(storage, /export async function createRoutePdfDownload/);
  assert.match(cron, /CRON_SECRET/);
  assert.match(cron, /generateDailyDeliveryRouteReports/);
  assert.ok(vercel.crons.some((item) =>
    item.path === "/api/cron/daily-delivery-routes" && item.schedule === "5 5 * * *"
  ));
  assert.equal(packageJson.dependencies.pdfkit, "0.21.0");
  assert.match(admin, /Rapports GPS journaliers/);
  assert.match(admin, /PDF individuel/);
  assert.match(courier, /positions horodatées sont archivées/);
});

test("store location is admin-selected and customer GPS is requested only after a click", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");
  const home = await read("../src/routes/index.jsx");
  const navigation = await read("../src/lib/store-navigation.jsx");
  const geolocation = await read("../src/lib/geolocation.js");
  assert.match(commerce, /adminSaveStoreLocation/);
  assert.match(commerce, /requireRole\(data\.token,\["admin"\]\)/);
  assert.match(commerce, /store_location/);
  assert.match(admin, /Position officielle de Lama Market/);
  assert.match(admin, /getPositionForPreview/);
  assert.match(home, /useStoreNavigation/);
  assert.match(home, /openMapPreview/);
  assert.match(home, /Trouver Lama/);
  assert.doesNotMatch(home, /window\.location\.assign|openstreetmap\.org\/directions/);
  assert.match(navigation, /getPreciseCurrentPosition/);
  assert.match(navigation, /fetchDrivingRoute/);
  assert.match(navigation, /watchCurrentPosition/);
  assert.match(geolocation, /enableHighAccuracy: true, maximumAge: 0/);
  assert.match(geolocation, /accuracy <= maxAccuracyMeters/);
  assert.doesNotMatch(admin, /navigator\.geolocation\.getCurrentPosition/);
  assert.doesNotMatch(home, /navigator\.geolocation\.getCurrentPosition|navigator\.geolocation\.watchPosition/);
});

test("customers never receive private GPS traces or administrative report controls", async () => {
  const orders = await read("../src/routes/commandes.jsx");
  const commerce = await read("../src/lib/commerce.js");
  assert.doesNotMatch(orders, /delivery_route_points|daily_delivery_route_reports|adminGetDeliveryRoutePdfDownloadUrl/);
  assert.match(commerce, /adminGetDeliveryRoutePdfDownloadUrl = createServerFn/);
});
