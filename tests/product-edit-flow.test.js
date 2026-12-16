import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM product editing uses one prefilled dialog instead of chained prompts", async () => {
  const admin = await read("../src/routes/admin.jsx");
  const editStart = admin.indexOf("function editProduct(p)");
  const editEnd = admin.indexOf("async function saveZone", editStart);
  assert.ok(editStart >= 0 && editEnd > editStart);

  const editFlow = admin.slice(editStart, editEnd);
  assert.doesNotMatch(editFlow, /window\.prompt\(/);
  assert.match(editFlow, /setEditingProduct\(/);
  assert.match(editFlow, /saveProductChanges/);
  assert.match(admin, /role="dialog" aria-modal="true"/);
  assert.match(admin, /aria-labelledby="edit-product-title"/);
  assert.match(admin, /autoFocus required maxLength="180"/);
  assert.match(admin, /datetime-local/);
  assert.match(admin, /Image principale \(URL\)/);
  assert.match(admin, /Enregistrer les modifications/);
});

test("product editing does not silently change inventory quantity or SKU", async () => {
  const admin = await read("../src/routes/admin.jsx");
  const saveStart = admin.indexOf("async function saveProductChanges");
  const saveEnd = admin.indexOf("async function saveZone", saveStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart);

  const saveFlow = admin.slice(saveStart, saveEnd);
  assert.match(saveFlow, /adminUpdateProduct/);
  assert.match(saveFlow, /lowStockThreshold/);
  assert.doesNotMatch(saveFlow, /\bstock\s*:/);
  assert.doesNotMatch(saveFlow, /\bsku\s*:/);
  assert.match(admin, /Pour ajuster le stock, utilisez l'onglet Inventaire/);
});

test("product editing dialog has responsive styles and clear saving state", async () => {
  const styles = await read("../src/styles/app.css");
  const admin = await read("../src/routes/admin.jsx");

  assert.match(styles, /\.product-edit-overlay\{position:fixed/);
  assert.match(styles, /\.product-edit-dialog\{width:min\(100%,760px\)/);
  assert.match(styles, /@media\(max-width:640px\)[\s\S]*\.product-edit-form \.form-two\{grid-template-columns:1fr\}/);
  assert.match(admin, /busy\?"Enregistrement…":"Enregistrer les modifications"/);
  assert.match(admin, /disabled=\{busy\}/);
});

test("admin product updates preserve an explicitly selected zero stock threshold", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const adminUpdateProduct");
  const end = commerce.indexOf("export const adminArchiveProduct", start);
  assert.ok(start >= 0 && end > start);
  const updateFlow = commerce.slice(start, end);
  assert.match(updateFlow, /thresholdValue===""\|\|thresholdValue==null/);
  assert.match(updateFlow, /Number\.isFinite\(Number\(thresholdValue\)\)/);
  assert.match(updateFlow, /Math\.max\(0,Number\(thresholdValue\)\)/);
  assert.match(updateFlow, /lowStockThreshold\]\)/);
});
