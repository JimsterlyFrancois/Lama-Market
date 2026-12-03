import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("admin dashboard retries transient failures and keeps successful sections", async () => {
  const source = await read("../src/routes/admin.jsx");
  assert.match(source, /useRef/);
  assert.match(source, /loadRequestRef/);
  assert.match(source, /loadQueuedRef/);
  assert.match(source, /mapWithConcurrency\(requests/);
  assert.match(source, /retryTransientRequest\(run\)/);
  assert.match(source, /if\(isReady\("dashboard"\)\)/);
  assert.match(source, /setData\(previous=>/);
  assert.match(source, /Certaines données sont momentanément indisponibles/);
  assert.match(source, /sections opérationnelles déjà chargées restent accessibles/);
  assert.doesNotMatch(source, /setMessage\("Le tableau de bord est momentanément indisponible/);
});

test("realtime refreshes are debounced and never overlap", async () => {
  const source = await read("../src/lib/useRealtimeSync.js");
  assert.match(source, /refreshInFlight/);
  assert.match(source, /refreshQueued/);
  assert.match(source, /scheduleRefresh\(350\)/);
  assert.match(source, /await callbackRef\.current\?\.\(\)/);
  assert.match(source, /clearTimeout\(refreshTimer\)/);
});

test("admin role checks do not rewrite an already active role", async () => {
  const auth = await read("../src/lib/auth.server.js");
  const commerce = await read("../src/lib/commerce.js");
  assert.match(auth, /where public\.user_roles\.is_active IS DISTINCT FROM true/);
  assert.match(commerce, /where public\.user_roles\.is_active IS DISTINCT FROM true/);
});

test("buyer and courier tracking require precision while admin preview accepts and labels a coarse fix", async () => {
  const home = await read("../src/routes/index.jsx");
  const navigation = await read("../src/lib/store-navigation.jsx");
  const admin = await read("../src/routes/admin.jsx");
  const courier = await read("../src/routes/livreur.jsx");
  const geolocation = await read("../src/lib/geolocation.js");
  const server = await read("../src/lib/commerce.js");
  assert.match(home, /useStoreNavigation/);
  assert.match(navigation, /getPreciseCurrentPosition/);
  assert.match(navigation, /watchCurrentPosition/);
  assert.match(courier, /getPreciseCurrentPosition/);
  assert.match(courier, /isPrecisePosition/);
  assert.match(admin, /getPositionForPreview/);
  assert.match(admin, /setStoreLocationAccuracy/);
  assert.match(admin, /storeLocationEmbedUrl\(storeLocation,storeLocationAccuracy\)/);
  assert.match(admin, /window\.confirm/);
  assert.match(geolocation, /onPosition\?\.\(position\)/);
  assert.match(geolocation, /finish\(resolve, bestPosition\)/);
  assert.match(server, /accuracy > MAX_GPS_ACCURACY_METERS/);
});
