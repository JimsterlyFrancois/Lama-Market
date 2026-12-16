import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read=(path)=>readFile(new URL(path,import.meta.url),"utf8");

test("product publisher is an explicit team role",async()=>{
  const migration=await read("../database/migrations/202612150001_product_publishing_role_and_image_provenance.sql");
  const staff=await read("../src/routes/equipe.jsx");
  assert.match(migration,/'product_publisher'/);
  for(const role of ["manager","cashier","inventory","fulfillment"])assert.match(migration,new RegExp("'"+role+"'"));
  assert.match(staff,/product_publisher: "Responsable des publications"/);
  assert.match(staff,/value="product_publisher"/);
});

test("publisher is restricted to product content and images",async()=>{
  const commerce=await read("../src/lib/commerce.js");
  const create=commerce.slice(commerce.indexOf("export const adminCreateProduct"),commerce.indexOf("export const adminAdjustStock"));
  const update=commerce.slice(commerce.indexOf("export const adminUpdateProduct"),commerce.indexOf("export const adminArchiveProduct"));
  const archive=commerce.slice(commerce.indexOf("export const adminArchiveProduct"),commerce.indexOf("export const markNotificationRead"));
  const stock=commerce.slice(commerce.indexOf("export const staffAdjustStock"),commerce.indexOf("export const adminGetProductStockHistory"));
  const workspace=commerce.slice(commerce.indexOf("export const getStaffWorkspace"),commerce.indexOf("export const getStaffCatalog"));
  assert.match(create,/requireStoreStaff\(data\.token, \["admin", "product_publisher"\]\)/);
  assert.match(create,/const stock = canManageStock[\s\S]*: 0/);
  assert.match(update,/requireStoreStaff\(data\.token, \["admin", "product_publisher"\]\)/);
  assert.match(update,/low_stock_threshold=coalesce/);
  assert.match(update,/sku=case when \$11 then \$12 else sku end/);
  assert.match(archive,/requireRole\(data\.token, \["admin"\]\)/);
  assert.match(stock,/requireStoreStaff\(data\.token, \["admin","manager","inventory"\]\)/);
  assert.match(workspace,/staff\.staffRole === "product_publisher"[\s\S]*select id,name,is_active/);
  assert.match(workspace,/const canSeeOrders = \["admin","manager","cashier","fulfillment"\]\.includes/);
  assert.match(workspace,/const canSeePayments = \["admin","manager","cashier"\]\.includes/);
  assert.match(commerce,/export const getStaffCatalog/);
});

test("publisher workspace supports drafts, image import and image result pagination",async()=>{
  const panel=await read("../src/components/staff/ProductPublisherPanel.jsx");
  const commerce=await read("../src/lib/commerce.js");
  assert.match(panel,/Enregistrer comme brouillon/);
  assert.match(panel,/Publier le produit/);
  assert.match(panel,/editingIsActive/);
  assert.match(panel,/shouldPublish/);
  assert.match(panel,/searchProductImages/);
  assert.match(panel,/searchImages\(page\+1\)/);
  assert.match(panel,/adminImportProductImage/);
  assert.match(panel,/sourceAttribution:imported\.attribution/);
  assert.match(commerce,/page_size", "12"/);
  assert.match(commerce,/pageCount:/);
});

test("ADM can assign or deactivate the product publisher role",async()=>{
  const staff=await read("../src/routes/equipe.jsx");
  const admin=await read("../src/routes/admin.jsx");
  const commerce=await read("../src/lib/commerce.js");
  assert.match(staff,/<ProductPublisherPanel \/>/);
  assert.match(staff,/Responsable des publications/);
  assert.equal((admin.match(/value="product_publisher"/g)||[]).length,2);
  assert.match(commerce,/"product_publisher"\]\.includes\(role\)/);
});
