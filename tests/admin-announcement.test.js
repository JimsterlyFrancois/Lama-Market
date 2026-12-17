import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("announcement flyer upload is admin-only, image-only, and limited to five megabytes", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const storage = await read("../src/lib/storage.server.js");

  assert.match(commerce, /getAnnouncementFlyerUploadUrl[\s\S]*?requireRole\(data\.token, \["admin"\]\)/);
  assert.match(commerce, /storage\.createAnnouncementFlyerUpload/);
  assert.match(storage, /site\/announcements\/lama-market-announcement-/);
  assert.match(storage, /image\/png/);
  assert.match(storage, /image\/jpeg/);
  assert.match(storage, /image\/webp/);
  assert.match(storage, /image\/gif/);
  assert.match(storage, /5 \* 1024 \* 1024/);
  assert.match(storage, /ContentLength: size/);
  assert.match(storage, /Number\.isInteger\(size\)/);
  assert.match(storage, /signableHeaders: new Set\(\["content-length"\]\)/);
});

test("announcement publication validates text and only accepts flyers from its own public storage path", async () => {
  const commerce = await read("../src/lib/commerce.js");

  assert.match(commerce, /getAdminStorefrontAnnouncement[\s\S]*?requireRole\(data\.token, \["admin"\]\)/);
  assert.match(commerce, /saveStorefrontAnnouncement[\s\S]*?requireRole\(data\.token, \["admin"\]\)/);
  assert.match(commerce, /store_announcement/);
  assert.match(commerce, /text\.length > 700/);
  assert.match(commerce, /site\/announcements\//);
  assert.match(commerce, /if \(isActive && \(!text \|\| !validFlyerUrl\)\)/);
  assert.match(commerce, /updated_by=excluded\.updated_by/);
});

test("only active announcements with both text and a valid flyer are exposed publicly", async () => {
  const commerce = await read("../src/lib/commerce.js");

  assert.match(commerce, /select key,value from public\.store_settings where key in \('hero_cover_url','store_location','store_announcement'\)/);
  assert.match(commerce, /savedAnnouncement\.isActive && savedAnnouncement\.text && savedAnnouncement\.flyerUrl/);
  assert.match(commerce, /announcement,\s*\n\s*\};/);
});

test("ADM provides a simple announcement editor with preview and publication control", async () => {
  const admin = await read("../src/routes/admin.jsx");

  assert.match(admin, /id:"announcement",label:"Annonce"/);
  assert.match(admin, /data-admin-panel="announcement"/);
  assert.match(admin, /onSubmit={saveAnnouncement}/);
  assert.match(admin, /onChange={uploadAnnouncementFlyer}/);
  assert.match(admin, /Aperçu du flyer de l’annonce/);
  assert.match(admin, /Afficher cette annonce sur l’accueil de la boutique/);
  assert.match(admin, /Enregistrer l’annonce/);
});

test("the storefront shows a tiny clickable announcement and opens a dedicated in-app page", async () => {
  const home = await read("../src/routes/index.jsx");
  const detail = await read("../src/routes/annonce.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(home, /announcement\?\.isActive/);
  assert.match(home, /<Link to="\/annonce"/);
  assert.match(home, /store-announcement-teaser/);
  assert.match(detail, /createFileRoute\("\/annonce"\)/);
  assert.match(detail, /getStorefrontSettings\(\)/);
  assert.match(detail, /announcement-detail-flyer/);
  assert.match(css, /\.store-announcement-teaser/);
  assert.match(css, /\.announcement-detail-page/);
  assert.match(css, /html\[data-theme="dark"\] \.store-announcement-teaser/);
});
