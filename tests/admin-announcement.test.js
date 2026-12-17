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

test("announcement storage accepts a list, validates each active item, and caps the list", async () => {
  const commerce = await read("../src/lib/commerce.js");

  assert.match(commerce, /function readStorefrontAnnouncements\(value\)/);
  assert.match(commerce, /Array\.isArray\(value\?\.items\)/);
  assert.match(commerce, /Array\.isArray\(data\.announcements\)/);
  assert.match(commerce, /submitted\.length > 12/);
  assert.match(commerce, /text\.length > 700/);
  assert.match(commerce, /if \(isActive && \(!text \|\| !validFlyerUrl\)\)/);
  assert.match(commerce, /items: announcements/);
  assert.match(commerce, /updated_by=excluded\.updated_by/);
});

test("public settings expose all valid active announcements and retain the legacy single-announcement key", async () => {
  const commerce = await read("../src/lib/commerce.js");

  assert.match(commerce, /readStorefrontAnnouncements\(settings\.store_announcement\)/);
  assert.match(commerce, /filter\(\(item\) => item\.isActive && item\.text && item\.flyerUrl\)/);
  assert.match(commerce, /announcements,/);
  assert.match(commerce, /announcement: announcements\[0\] \|\| null/);
});

test("ADM can create, edit, publish, and hide several announcements", async () => {
  const admin = await read("../src/routes/admin.jsx");

  assert.match(admin, /id:"announcement",label:"Annonce"/);
  assert.match(admin, /data-admin-panel="announcement"/);
  assert.match(admin, /storeAnnouncements\.map/);
  assert.match(admin, /startNewAnnouncement/);
  assert.match(admin, /editStoreAnnouncement/);
  assert.match(admin, /toggleStoreAnnouncement/);
  assert.match(admin, /onSubmit={saveAnnouncement}/);
  assert.match(admin, /onChange={uploadAnnouncementFlyer}/);
  assert.match(admin, /Afficher cette annonce sur l’accueil de la boutique/);
  assert.match(admin, /Enregistrer l’annonce/);
});

test("the homepage rotates active announcements in a compact floating chip and respects reduced motion", async () => {
  const home = await read("../src/routes/index.jsx");
  const detail = await read("../src/routes/annonce.jsx");
  const root = await read("../src/routes/__root.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(home, /appearance\.announcements/);
  assert.match(home, /store-announcement-float/);
  assert.match(home, /setInterval/);
  assert.match(home, /9000/);
  assert.match(home, /prefers-reduced-motion: reduce/);
  assert.match(home, /document\.hidden/);
  assert.match(home, /Afficher l’annonce suivante/);
  assert.match(detail, /settings\.announcements/);
  assert.match(detail, /displayedAnnouncements\.map/);
  assert.match(css, /\.store-announcement-float/);
  assert.match(css, /\.store-announcement-next/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /\.global-theme-toggle span \{\s*display: none/);
  assert.match(root, /global-theme-toggle/);
  assert.match(css, /\.announcement-detail-list/);
});


test("product purchase buttons share a baseline and descriptions cannot stretch cards unevenly", async () => {
  const home = await read("../src/routes/index.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(home, /search=\{\{ id: currentAnnouncement\.id \}\}/);
  assert.match(css, /\.product-grid\s*\{[^}]*align-items:\s*stretch/s);
  assert.match(css, /\.product-card\s*\{[^}]*display:\s*flex/s);
  assert.match(css, /\.product-info\s*\{[^}]*flex-direction:\s*column/s);
  assert.match(css, /\.product-bottom\s*\{[^}]*margin-top:\s*auto/s);
  assert.match(css, /\.add-cart-button\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /-webkit-line-clamp:\s*2/);
});

test("announcement teaser opens the tapped announcement while unselected announcements remain available", async () => {
  const home = await read("../src/routes/index.jsx");
  const detail = await read("../src/routes/annonce.jsx");

  assert.match(home, /search=\{\{ id: currentAnnouncement\.id \}\}/);
  assert.doesNotMatch(home, /onMouseEnter=\{\(\) => setAnnouncementPaused\(true\)\}/);
  assert.match(detail, /validateSearch/);
  assert.match(detail, /Route\.useSearch\(\)/);
  assert.match(detail, /selectedAnnouncementId/);
  assert.match(detail, /\[selectedAnnouncement, \.\.\.announcements\.filter/);
  assert.match(detail, /displayedAnnouncements\.map/);
});



test("ADM can permanently delete an announcement and its own flyer from object storage", async () => {
  const admin = await read("../src/routes/admin.jsx");
  const commerce = await read("../src/lib/commerce.js");
  const storage = await read("../src/lib/storage.server.js");

  assert.match(admin, /adminDeleteStorefrontAnnouncement/);
  assert.match(admin, /deleteStoreAnnouncement/);
  assert.match(admin, /Supprimer/);
  assert.match(admin, /window\.confirm/);
  assert.match(admin, /danger-action/);
  assert.match(storage, /deleteAnnouncementFlyer/);
  assert.match((await read("../src/styles/app.css")), /admin-announcement-item-actions \.danger-action/);
  assert.match(commerce, /adminDeleteStorefrontAnnouncement = createServerFn/);
  assert.match(commerce, /requireRole\(data\.token, \["admin"\]\)/);
  assert.match(commerce, /select value from public\.store_settings where key='store_announcement' limit 1 for update/);
  assert.match(commerce, /storage\.deleteAnnouncementFlyer/);
  assert.match(commerce, /client\.query\("commit"\)/);
  assert.match(storage, /DeleteObjectCommand/);
  assert.match(storage, /site\/announcements\/lama-market-announcement-/);
  assert.match(storage, /allowedKey\.test\(key\)/);
});
