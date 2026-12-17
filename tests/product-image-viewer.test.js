import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("customer product photos can open in a full-screen viewer without cropping", async () => {
  const component = await read("../src/components/site/ProductDetailDialog.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(component, /setExpandedImage\(true\)/);
  assert.match(component, /className="product-image-fullscreen"/);
  assert.match(component, /aria-label="Fermer la photo agrandie"/);
  assert.match(component, /ref={fullscreenCloseRef}/);
  assert.match(component, /fullscreenCloseRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(component, /event\.key === "Tab"/);
  assert.match(component, /event\.stopPropagation\(\)/);
  assert.match(component, /event\.key === "Escape"/);
  assert.match(css, /\.product-image-fullscreen/);
  assert.match(css, /object-fit: contain/);
  assert.match(css, /max-height: calc\(100dvh - 16px\)/);
  assert.match(css, /height: min\(48svh, 390px\)/);
});

test("product detail image layout remains responsive and exposes a keyboard-accessible expand action", async () => {
  const component = await read("../src/components/site/ProductDetailDialog.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(component, /aria-label="Afficher la photo en plein écran"/);
  assert.match(component, /aria-modal="true"/);
  assert.match(component, /onOpenChange\(false\)/);
  assert.match(css, /\.product-detail-image-expand > img/);
  assert.match(css, /\.product-detail-main-image/);
});
