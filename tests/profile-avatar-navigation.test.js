import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the signed-in profile photo replaces the account control and opens the profile directly", async () => {
  const menu = await read("../src/components/site/AccountMenu.jsx");
  const home = await read("../src/routes/index.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(home, /<AccountMenu compact \/>/);
  assert.match(menu, /to="\/compte"/);
  assert.match(menu, /aria-label="Ouvrir mon profil"/);
  assert.match(menu, /profile\?\.profile\?\.image \|\| result\?\.user\?\.image \|\| current\.image/);
  assert.match(menu, /onError=\{\(\) => setAvatarUrl\("\")\}/);
  assert.doesNotMatch(menu, /aria-haspopup="menu"|role="menu"|setOpen/);
  assert.match(css, /\.account-avatar-link \.account-menu-avatar/);
  assert.match(css, /object-fit: cover/);
});

test("profile photo upload persists the selected image in the authenticated user profile", async () => {
  const profile = await read("../src/routes/compte.jsx");
  const commerce = await read("../src/lib/commerce.js");
  assert.match(profile, /getProfilePhotoUploadUrl/);
  assert.match(profile, /avatarUrl:signed\.publicUrl/);
  assert.match(profile, /setProfile\(current=>\(\{\.\.\.current,image:signed\.publicUrl\}\)\)/);
  assert.match(commerce, /update neon_auth\."user" set image=\$2/);
});
