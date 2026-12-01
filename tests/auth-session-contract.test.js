import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("P0: Neon Auth sends cross-origin cookies and requests a real JWT from token()", async () => {
  const client = await read("../src/lib/auth-client.js");
  assert.ok(client.includes('credentials: "include"'));
  assert.ok(client.includes("authClient.getSession"));
  assert.ok(client.includes("authClient.token()"));
  assert.ok(client.includes("accessTokenRequest"));
  assert.doesNotMatch(client, /session\?\.data\?\.session\?\.token/);
  assert.doesNotMatch(client, /X-Force-Fetch/);
  assert.doesNotMatch(client, /localStorage.*token|sessionStorage.*token/i);
});

test("P0: sign-in remembers the administrator's browser session", async () => {
  const auth = await read("../src/routes/auth.jsx");
  assert.match(auth, /rememberMe:true/);
});

test("P0: login cannot launch duplicate workspace redirects", async () => {
  const auth = await read("../src/routes/auth.jsx");
  assert.match(auth, /useRef/);
  assert.match(auth, /workspaceRequest/);
  assert.match(auth, /access\.primaryRole==="admin"\?"\/admin":"\/compte"/);
});

test("P1: Lama Market always renders in light mode without a theme toggle", async () => {
  const root = await read("../src/routes/__root.jsx");
  assert.match(root, /data-theme="light"/);
  assert.doesNotMatch(root, /GlobalThemeToggle|global-floating-actions|Mode sombre/);
});
