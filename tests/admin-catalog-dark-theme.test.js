import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM catalogue dark theme uses deep green product surfaces and gray separators", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /html\[data-theme="dark"\] \.commerce-panel\[data-admin-panel="products"\] \{\s*background: #1b3023/);
  assert.match(css, /\.admin-product-card \{\s*background: #19271e/);
  assert.match(css, /\.admin-product-line \{[\s\S]*border-bottom: 1px solid #46505a/);
  assert.match(css, /\.admin-gallery-item \{\s*background: #22352a/);
  assert.match(css, /\.admin-product-gallery > label \{\s*background: #19271e/);
  assert.match(css, /\.admin-product-info strong \{\s*color: #f0f2f4/);
  assert.match(css, /\.admin-product-info small \{\s*color: #b8c1c9/);
});

test("archive and delete actions are explicitly marked and remain clearly red in dark mode", async () => {
  const admin = await read("../src/routes/admin.jsx");
  const css = await read("../src/styles/app.css");
  assert.ok(admin.includes('className="text-button danger-action"') && admin.includes(">Archiver</button>"));
  assert.ok(admin.includes('className="text-button danger-action"') && admin.includes(">Supprimer</button>"));
  assert.match(css, /\.danger-action \{\s*background: #482729;\s*border-color: #8d484b;\s*color: #ffaaa6/);
  assert.match(css, /\.danger-action:hover,[\s\S]*?background: #633136/);
});

test("product edit dialog uses neutral dark surfaces and readable input colors", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.product-edit-dialog\{[^}]*background:#fff/);
  assert.match(css, /html\[data-theme="dark"\] \.product-edit-dialog \{\s*background: #1b2229/);
  assert.match(css, /\.product-edit-header h2 \{\s*color: #f0f2f4/);
  assert.match(css, /\.product-edit-form select,[\s\S]*?color: #eef1f4/);
  assert.match(css, /\.product-edit-actions \{\s*background: #1b2229/);
});

test("catalogue dark overrides stay isolated and preserve the light theme defaults", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.commerce-panel\[data-admin-panel="products"\]/);
  assert.match(css, /html\[data-theme="dark"\][\s\S]*\.commerce-panel\[data-admin-panel="products"\]/);
  assert.match(css, /\.admin-product-card\{[^}]*background:var\(--surface\)/);
  assert.doesNotMatch(css, /html\[data-theme="dark"\] \.commerce-panel \.admin-product-card\s*\{[^}]*!important/);
});
