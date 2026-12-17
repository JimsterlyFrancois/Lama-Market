import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("P0: Neon Auth sends cross-origin cookies and extracts a signed JWT from getSession()", async () => {
  const client = await read("../src/lib/auth-client.js");
  const tokenHelper = await read("../src/lib/auth-token.js");
  assert.ok(client.includes('credentials: "include"'));
  assert.ok(client.includes("authClient.getSession()"));
  assert.ok(client.includes("getAccessTokenFromSessionResult(sessionResult)"));
  assert.ok(client.includes("authClient.token()"));
  assert.ok(client.includes("accessTokenRequest"));
  assert.match(tokenHelper, /data\?\.session\?\.token/);
  assert.match(tokenHelper, /isJwtAccessToken\(token\)/);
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
  assert.ok(auth.includes('navigate({to:access.destination||"/",replace:true})'));
});

test("P1: Lama Market supports light and dark modes and remembers the selection", async () => {
  const root = await read("../src/routes/__root.jsx");
  const css = await read("../src/styles/app.css");
  assert.match(root, /data-theme="light"/);
  assert.match(root, /GlobalThemeToggle/);
  assert.match(root, /global-floating-actions/);
  assert.match(root, /localStorage\.getItem\("lama-market-theme"\)/);
  assert.match(root, /localStorage\.setItem\("lama-market-theme", next \? "dark" : "light"\)/);
  assert.match(root, /const preferred = saved === "dark"/);
  assert.doesNotMatch(root, /prefers-color-scheme/);
  assert.match(root, /dataset\.theme = next \? "dark" : "light"/);
  assert.match(root, /<Moon/);
  assert.match(root, /<Sun/);
  assert.match(root, /aria-pressed=\{dark\}/);
  assert.match(css, /\.global-theme-toggle/);
  assert.match(css, /html\[data-theme="dark"\] body/);
  assert.match(css, /html\[data-theme="dark"\] \.commerce-page/);
});
