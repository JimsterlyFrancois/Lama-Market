import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("catalogue image opens a product details dialog", async () => {
  const route = await read("../src/routes/index.jsx");
  assert.match(route, /ProductDetailDialog/);
  assert.match(route, /onClick=\{\(\) => setDetailsOpen\(true\)\}/);
  assert.match(route, /product-image-open/);
});

test("product details expose full description and associated gallery images", async () => {
  const dialog = await read("../src/components/site/ProductDetailDialog.jsx");
  assert.match(dialog, /product\.description/);
  assert.match(dialog, /product\?\.images/);
  assert.match(dialog, /product-detail-thumbnails/);
  assert.match(dialog, /changeImage/);
  assert.match(dialog, /createPortal\(/);
  assert.match(dialog, /document\.body/);
  assert.match(dialog, /event\.key === "Escape"/);
  assert.match(dialog, /event\.target === event\.currentTarget/);
});

test("product details restore focus and keep the page scroll state when closed", async () => {
  const dialog = await read("../src/components/site/ProductDetailDialog.jsx");
  assert.match(dialog, /previouslyFocused\.focus/);
  assert.match(dialog, /document\.body\.style\.overflow = previousOverflow/);
});

test("catalogue and admin gallery images stay compact without changing source files", async () => {
  const css = await read("../src/styles/app.css");
  assert.match(css, /\.product-image-wrap\{height:158px/);
  assert.match(css, /\.admin-gallery-item>img\{display:block;width:96px;height:88px/);
  assert.match(css, /\.product-detail-main-image>img\{display:block;width:100%;height:100%;object-fit:contain/);
  assert.match(css, /\.admin-image-preview\{max-width:130px;max-height:110px/);
  assert.match(css, /--product-dialog-surface: #ffffff/);
  assert.match(css, /html\[data-theme="dark"\][\s\S]*--product-dialog-surface: #19271e/);
  assert.match(css, /\.product-detail-description p \{[\s\S]*color: var\(--product-dialog-muted\)/);
  assert.match(css, /\.product-card \.product-description \{ color: #56685d; \}/);
  assert.match(css, /html\[data-theme="dark"\] \.product-detail-price strong \{ color: #b4d47a; \}/);
  assert.match(css, /\.product-card \.product-description \{[\s\S]*font-size: 12px/);
});


test("product visualisation replaces failed remote images with an offline-safe placeholder", async () => {
  const dialog = await read("../src/components/site/ProductDetailDialog.jsx");
  const route = await read("../src/routes/index.jsx");
  assert.match(dialog, /onError=\{\(\) => markImageFailed\(activeImage\.url\)\}/);
  assert.match(dialog, /failedImageUrls\.has\(activeImage\.url\)/);
  assert.match(dialog, /Aperçu indisponible\. Vérifiez votre connexion\./);
  assert.match(route, /imageUnavailable/);
  assert.match(route, /onError=\{\(\) => setImageUnavailable\(true\)\}/);
});

test("the header uses an account icon while the profile page can still save a photo", async () => {
  const route = await read("../src/routes/index.jsx");
  const menu = await read("../src/components/site/AccountMenu.jsx");
  const profile = await read("../src/routes/compte.jsx");
  assert.match(route, /<AccountMenu compact \/>/);
  assert.match(menu, /UserRound/);
  assert.ok(menu.includes('to={authenticated ? "/compte" : "/auth"}'));
  assert.doesNotMatch(menu, /avatarUrl|getMyProfile|<img|account-menu-avatar/);
  assert.match(profile, /getProfilePhotoUploadUrl/);
  assert.match(profile, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(profile, /avatarUrl:signed\.publicUrl/);
});;
