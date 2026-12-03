import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("live courier GPS is admin-only and limited to deliveries in transit", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");
  const courier = await read("../src/routes/livreur.jsx");
  const geolocation = await read("../src/lib/geolocation.js");
  const migration = await read("../database/migrations/202612010001_delivery_live_gps.sql");

  assert.match(migration, /delivery_live_locations/);
  assert.match(commerce, /export const getAdminFieldCouriers/);
  assert.match(commerce, /requireRole\(data\.token,\s*\["admin"\]\)/);
  assert.match(commerce, /d\.status='in_transit'/);
  assert.match(commerce, /interval '60 seconds'/);
  assert.match(admin, /Dernière position ancienne/);
  assert.match(commerce, /export const updateCourierLiveLocation/);
  assert.match(commerce, /requireRole\(data\.token,\s*\["courier"\]\)/);
  assert.match(commerce, /delete from public\.delivery_live_locations where delivery_id=/);
  assert.match(admin, /label:"Mes livreurs sur le terrain"/);
  assert.match(admin, /data-admin-panel="field"/);
  assert.match(admin, /openstreetmap\.org\/export\/embed\.html/);
  assert.match(courier, /getPreciseCurrentPosition/);
  assert.match(courier, /isPrecisePosition/);
  assert.match(geolocation, /watchPosition/);
  assert.match(geolocation, /Autorisez la localisation précise/);
  assert.doesNotMatch(courier, /navigator\.geolocation\.getCurrentPosition/);
  assert.match(courier, /watchCurrentPosition/);
  assert.match(courier, /Suivi GPS satellite actif/);
  assert.match(courier, /openNavigationToAddress/);
  assert.match(courier, /Itinéraire GPS/);
  assert.match(courier, /GPS est obligatoire pour démarrer/);
  assert.match(geolocation, /Autorisez la localisation précise/);
  assert.match(commerce, /data\.status==="in_transit"\?readLiveLocation\(data\.location\):null/);
  assert.doesNotMatch(courier, /La livraison peut continuer sans partage de position/);
});

test("customer order screens never receive or request private live GPS data", async () => {
  const orders = await read("../src/routes/commandes.jsx");
  const commerce = await read("../src/lib/commerce.js");
  assert.doesNotMatch(orders, /delivery_live_locations|getAdminFieldCouriers|updateCourierLiveLocation|navigator\.geolocation/);
  assert.match(commerce, /getAdminFieldCouriers = createServerFn/);
  assert.match(commerce, /await requireRole\(data\.token, \["admin"\]\)/);
});
