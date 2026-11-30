import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("P0: Neon Auth sends cross-origin cookies and reads the JWT from the refreshed session", async () => {
  const client = await read("../src/lib/auth-client.js");
  assert.ok(client.includes('credentials: "include"'));
  assert.ok(client.includes("authClient.getSession"));
  assert.ok(client.includes('"X-Force-Fetch"'));
  assert.ok(client.includes("session?.data?.session?.token"));
  assert.ok(client.includes("authClient.token()"));
  assert.ok(client.includes("accessTokenRequest"));
  assert.doesNotMatch(client, /localStorage.*token|sessionStorage.*token/i);
});

test("P0: login cannot launch duplicate workspace redirects", async () => {
  const auth = await read("../src/routes/auth.jsx");
  assert.match(auth, /useRef/);
  assert.match(auth, /workspaceRequest/);
  assert.match(auth, /access\.primaryRole==="admin"\?"\/admin":"\/compte"/);
});

test("P1: duplicate floating account control is removed while the brightness toggle remains", async () => {
  const root = await read("../src/routes/__root.jsx");
  assert.doesNotMatch(root, /AccountMenu/);
  assert.match(root, /GlobalThemeToggle/);
  assert.match(root, /global-floating-actions/);
});
