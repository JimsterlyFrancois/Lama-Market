import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateDistanceMeters, fetchDrivingRoute } from "../src/lib/store-route.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("calculates a geographic distance from valid GPS coordinates", () => {
  const distance = calculateDistanceMeters(
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 1 },
  );
  assert.ok(distance > 111000 && distance < 112000);
});

test("rejects invalid GPS coordinates", () => {
  assert.throws(
    () => calculateDistanceMeters(
      { latitude: 94, longitude: 0 },
      { latitude: 0, longitude: 1 },
    ),
    /Coordonnées GPS invalides/,
  );
});

test("returns road distance, duration and map geometry from the routing service", async () => {
  let requestedUrl = "";
  const route = await fetchDrivingRoute(
    { latitude: 19.75, longitude: -72.2 },
    { latitude: 19.76, longitude: -72.19 },
    async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        json: async () => ({
          code: "Ok",
          routes: [{
            distance: 2450,
            duration: 510,
            geometry: { coordinates: [[-72.2, 19.75], [-72.19, 19.76]] },
          }],
        }),
      };
    },
  );

  assert.match(requestedUrl, /route\/v1\/driving/);
  assert.equal(route.distanceMeters, 2450);
  assert.equal(route.durationSeconds, 510);
  assert.deepEqual(route.coordinates, [[19.75, -72.2], [19.76, -72.19]]);
});

test("keeps the route controller at the app root and exposes the map in progress", async () => {
  const root = await read("../src/routes/__root.jsx");
  const home = await read("../src/routes/index.jsx");
  const navigation = await read("../src/lib/store-navigation.jsx");

  assert.match(root, /StoreNavigationProvider/);
  assert.match(home, /Trouver Lama/);
  assert.match(home, /Voir mon trajet/);
  assert.match(navigation, /Trajet en cours vers Lama Market/);
  assert.match(navigation, /Réduire et continuer dans Lama Market/);
});

test("reports a routing service error without opening another navigation app", async () => {
  await assert.rejects(
    fetchDrivingRoute(
      { latitude: 19.75, longitude: -72.2 },
      { latitude: 19.76, longitude: -72.19 },
      async () => ({ ok: false }),
    ),
    /calcul de l'itinéraire est momentanément indisponible/,
  );

  const home = await read("../src/routes/index.jsx");
  assert.doesNotMatch(home, /window\.location\.assign/);
});
