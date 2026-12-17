import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("inventory movement history is restricted to authorized stock roles", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const staffListStockMovements");
  const end = commerce.indexOf("export const staffAdjustStock", start);
  assert.ok(start >= 0 && end > start);
  const endpoint = commerce.slice(start, end);

  assert.match(endpoint, /requireStoreStaff\(data\.token, \["admin","manager","inventory"\]\)/);
  assert.match(endpoint, /from public\.stock_movements sm/);
  assert.match(endpoint, /join public\.products p on p\.id=sm\.product_id/);
  assert.match(endpoint, /left join neon_auth\."user" u on u\.id=sm\.created_by/);
  assert.match(endpoint, /Math\.min\(100/);
  assert.match(endpoint, /order by sm\.created_at desc limit \$2/);
});

test("inventory members get practical dashboard, product, alert, movement and adjustment tabs", async () => {
  const inventory = await read("../src/components/staff/InventoryWorkspace.jsx");
  const team = await read("../src/routes/equipe.jsx");

  for (const label of ["Vue générale", "Produits", "Alertes", "Mouvements", "Ajuster le stock"]) {
    assert.ok(inventory.includes(label), "Missing inventory tab: " + label);
  }
  assert.match(inventory, /aria-selected=\{activeTab === tab\.id\}/);
  assert.match(inventory, /Rechercher un produit/);
  assert.match(inventory, /Filtrer l'historique/);
  assert.match(inventory, /Motif de l'ajustement/);
  assert.match(inventory, /Le stock ne peut pas devenir négatif/);
  assert.match(team, /canHandleStock && <InventoryWorkspace/);
  assert.match(team, /<InventoryWorkspace/);
  assert.match(team, /staffAdjustStock/);
});

test("inventory workspace has responsive light and dark theme styling", async () => {
  const css = await read("../src/components/staff/InventoryWorkspace.css");
  assert.match(css, /html\[data-theme="dark"\]/);
  assert.match(css, /@media\(max-width:850px\)/);
  assert.match(css, /@media\(max-width:600px\)/);
  assert.match(css, /\.inventory-tabs/);
  assert.match(css, /\.inventory-movement-row/);
});
