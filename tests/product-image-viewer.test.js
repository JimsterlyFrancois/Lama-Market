import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("storefront product cards open a detail gallery without navigation", async () => {
  const source = await read("../src/routes/index.jsx");
  assert.match(source, /ProductImageViewer/);
  assert.match(source, /setViewerOpen\(true\)/);
  assert.match(source, /aria-label=\{\`Voir les photos et détails/);
});

test("admin product gallery opens the same full image viewer", async () => {
  const source = await read("../src/routes/admin.jsx");
  assert.match(source, /ProductImageViewer product=\{previewProduct\}/);
  assert.match(source, /setPreviewProduct\(p\)/);
  assert.match(source, /admin-gallery-image-button/);
});

test("product viewer shows the complete description and only attached images", async () => {
  const source = await read("../src/components/site/ProductImageViewer.jsx");
  assert.match(source, /product\.description/);
  assert.match(source, /product\.images/);
  assert.match(source, /setActiveIndex/);
  assert.match(source, /ArrowRight/);
  assert.match(source, /ArrowLeft/);
  assert.match(source, /Aucune photo disponible/);
});

test("product cards and admin galleries use compact thumbnails with responsive viewer", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.product-image-wrap\{height:158px\}/);
  assert.match(css, /\.admin-gallery-image-button/);
  assert.match(css, /\.product-viewer-dialog/);
  assert.match(css, /@media\(max-width:680px\)/);
});
