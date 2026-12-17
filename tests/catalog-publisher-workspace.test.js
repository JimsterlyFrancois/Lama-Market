import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM can appoint and revoke a dedicated catalogue publisher", async () => {
  const migration = await read("../database/migrations/202612150001_catalog_publisher_workspace.sql");
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");

  assert.match(migration, /catalog_editor/);
  assert.match(admin, /value="catalog_editor"/);
  assert.match(commerce, /"manager","cashier","inventory","fulfillment","catalog_editor"/);
  assert.match(commerce, /staff_role=\$2,is_active=\$3/);
  assert.doesNotMatch(commerce.slice(commerce.indexOf("export const staffUpdateOrderStatus"), commerce.indexOf("export const staffAdjustStock")), /catalog_editor/);
});

test("catalogue publishing APIs require the dedicated staff role or ADM", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const getCatalogPublicationWorkspace");
  const end = commerce.indexOf("export const staffUpdateOrderStatus", start);
  assert.ok(start >= 0 && end > start);
  const publicationApi = commerce.slice(start, end);

  assert.match(publicationApi, /requireStoreStaff\(data\.token, \["catalog_editor"\]\)/);
  assert.match(publicationApi, /created_by=\$1/);
  assert.match(publicationApi, /for update/);
  assert.match(publicationApi, /product_images/);
  assert.match(publicationApi, /license_url/);
});

test("publisher workspace supports licensed image search, durable drafts, and publication", async () => {
  const component = await read("../src/components/staff/CatalogWorkspace.jsx");
  const commerce = await read("../src/lib/commerce.js");

  assert.match(component, /searchProductImages/);
  assert.ok(component.includes("Page {page}"));
  assert.match(component, /saveCatalogProductDraft/);
  assert.match(component, /publishCatalogProductDraft/);
  assert.match(commerce, /const pageSize = 20/);
  assert.match(commerce, /hasMore/);
});

test("catalog editor searches and paginates all published products on the server", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const component = await read("../src/components/staff/CatalogWorkspace.jsx");
  const start = commerce.indexOf("export const getCatalogPublicationWorkspace");
  const end = commerce.indexOf("export const updateCatalogPublishedProduct", start);
  assert.ok(start >= 0 && end > start);
  const listing = commerce.slice(start, end);
  assert.ok(listing.includes("const pageSize = 30;"));
  assert.ok(listing.includes("name ilike $"));
  assert.ok(listing.includes("category ilike $"));
  assert.ok(listing.includes("productsTotal: Number(productCount.rows[0]?.total || 0)"));
  assert.ok(listing.includes("limit $" ) && listing.includes("offset $"));
  assert.doesNotMatch(listing, /limit 150/);
  assert.ok(component.includes("query,status:filter"));
  assert.ok(component.includes("setProductsTotal(Number(data.productsTotal)||0)"));
  assert.ok(component.includes("productsPage+1"));
  assert.ok(component.includes("productsPage-1"));
  assert.ok(component.includes("Précédent"));
  assert.ok(component.includes("Suivant"));
});

test("customer catalog exposes product-name alt text, not image attribution metadata", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const catalogStart = commerce.indexOf("export const getCatalog");
  const catalogEnd = commerce.indexOf("export const getMyProfile", catalogStart);
  assert.ok(catalogStart >= 0 && catalogEnd > catalogStart);
  const publicCatalog = commerce.slice(catalogStart, catalogEnd);

  assert.match(publicCatalog, /'altText',p\.name/);
  assert.doesNotMatch(publicCatalog, /source_url|creator_name|license_url/);

  const publishStart = commerce.indexOf("export const publishCatalogProductDraft");
  const publishEnd = commerce.indexOf("export const staffUpdateOrderStatus", publishStart);
  const publishApi = commerce.slice(publishStart, publishEnd);
  assert.match(publishApi, /creator_name,license,license_url/);
  assert.match(publishApi, /productId, imageKey, name, sourceUrl/);
});


test("ADM can appoint, change and revoke the catalogue publisher workspace", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");
  const updateStart = commerce.indexOf("export const adminUpdateStaff");
  const updateEnd = commerce.indexOf("export const getCatalogPublicationWorkspace", updateStart);
  const update = commerce.slice(updateStart, updateEnd);

  assert.match(update, /"catalog_editor"/);
  assert.match(update, /requireRole\(data\.token, \["admin"\]\)/);
  assert.match(admin, /Publication · création de produits/);
  assert.match(admin, /Responsabilité mises à jour|updateStaff/);
  assert.match(admin, /Ouvrir l’espace de préparation/);
});
