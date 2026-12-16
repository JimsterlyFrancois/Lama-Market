import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM product cards and galleries receive dark surfaces with readable text", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /html\[data-theme="dark"\] \.commerce-panel\[data-admin-panel="products"\] \.admin-product-card/);
  assert.match(css, /\.admin-product-info strong \{\s*color: #e3efe5/);
  assert.match(css, /\.admin-gallery-item \{\s*background: #22352a/);
  assert.match(css, /\.admin-product-gallery > label \{\s*background: #1d2d23/);
  assert.match(css, /\.admin-product-line > \.text-button:last-child/);
});

test("ADM product edit dialog also uses the dark theme without changing light defaults", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.product-edit-dialog\{[^}]*background:#fff/);
  assert.match(css, /html\[data-theme="dark"\] \.product-edit-dialog \{\s*background: #19271e/);
  assert.match(css, /html\[data-theme="dark"\] \.product-edit-header h2 \{\s*color: #e3efe5/);
  assert.match(css, /html\[data-theme="dark"\] \.product-edit-actions \{\s*background: #19271e/);
});

test("dark-mode rules are scoped to the ADM products panel and shared edit dialog", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.commerce-panel\[data-admin-panel="products"\] \.admin-product-card/);
  assert.match(css, /\.commerce-panel\[data-admin-panel="products"\] \.admin-gallery-item/);
  assert.doesNotMatch(css, /html\[data-theme="dark"\] \.commerce-panel \.admin-product-card\s*\{[^}]*!important/);
});
