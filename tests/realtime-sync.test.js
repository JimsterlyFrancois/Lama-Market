import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Neon Realtime is configured through the official SDK", async () => {
  const pkg = JSON.parse(await read("../package.json"));
  assert.equal(pkg.dependencies["@neon/realtime"], "0.2.2");
  const server = await read("../src/lib/realtime.server.js");
  const hook = await read("../src/lib/useRealtimeSync.js");
  assert.match(server, /createRealtime/);
  assert.match(server, /rawSql/);
  assert.match(server, /NEON_REALTIME_SECRET/);
  assert.match(hook, /createRealtimeClient/);
  assert.match(hook, /subscription\.renew/);
  assert.match(hook, /!import\.meta\.env\.VITE_NEON_REALTIME_URL/);
});

test("Realtime change feed scopes private rows to the verified user or authorized staff", async () => {
  const server = await read("../src/lib/realtime.server.js");
  assert.match(server, /o\.customer_id=\$1/);
  assert.match(server, /sm\.user_id=\$1 AND sm\.is_active=true/);
  assert.match(server, /d\.courier_id=\$1/);
  assert.match(server, /n\.user_id=\$1/);
  assert.match(server, /c\.user_id=\$1/);
  assert.match(server, /md5\(to_jsonb/);
  assert.doesNotMatch(server, /SELECT\s+\*\s+FROM\s+public\.(orders|payments|addresses)/i);
});

test("Realtime refresh is wired to buyer, responsible, admin and courier workspaces", async () => {
  for (const path of [
    "../src/routes/index.jsx",
    "../src/routes/admin.jsx",
    "../src/routes/equipe.jsx",
    "../src/routes/compte.jsx",
    "../src/routes/commandes.jsx",
    "../src/routes/panier.jsx",
    "../src/routes/livreur.jsx",
  ]) {
    const source = await read(path);
    assert.match(source, /useRealtimeSync/);
  }
});

test("the Realtime signing secret is not exposed through Vite environment variables", async () => {
  const env = await read("../.env.example");
  assert.match(env, /^NEON_REALTIME_SECRET=/m);
  assert.doesNotMatch(env, /^VITE_NEON_REALTIME_SECRET=/m);
});


test("the storefront hides infrastructure errors and retries catalogue sync automatically", async () => {
  const home = await read("../src/routes/index.jsx");
  const root = await read("../src/routes/__root.jsx");
  const css = await read("../src/styles/app.css");
  assert.match(home, /setError\(true\)/);
  assert.doesNotMatch(home, /Catalogue en attente de connexion|DATABASE_URL|Réessayer/);
  assert.match(home, /setTimeout\(\(\) => \{/);
  assert.match(home, /addEventListener\("online"/);
  assert.match(home, /addEventListener\("offline"/);
  assert.match(home, /hero-connection-logo/);
  assert.match(home, /Connectez-vous à une source Internet/);
  assert.match(home, /catalog-sync-spinner/);
  assert.doesNotMatch(root, /lama-market-cover\.webp/);
  assert.match(css, /\.catalog-sync-spinner/);
  assert.match(css, /\.hero-connection-state/);
});
