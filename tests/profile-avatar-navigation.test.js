import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the header uses a simple account icon and opens the account area", async () => {
  const menu = await read("../src/components/site/AccountMenu.jsx");
  const home = await read("../src/routes/index.jsx");
  const css = await read("../src/styles/app.css");

  assert.match(home, /<AccountMenu compact \/>/);
  assert.match(menu, /UserRound/);
  assert.match(menu, /to=\{authenticated \? "\/compte" : "\/auth"\}/);
  assert.match(menu, /aria-label=\{authenticated \? "Ouvrir mon compte"/);
  assert.doesNotMatch(menu, /account-menu-avatar|avatarUrl|getMyProfile|<img/);
  assert.doesNotMatch(css, /account-avatar-link|account-menu-avatar/);
});

test("profile photo upload persists the selected image in the authenticated user profile", async () => {
  const profile = await read("../src/routes/compte.jsx");
  const commerce = await read("../src/lib/commerce.js");
  assert.match(profile, /getProfilePhotoUploadUrl/);
  assert.match(profile, /avatarUrl:signed\.publicUrl/);
  assert.match(profile, /setProfile\(current=>\(\{\.\.\.current,image:signed\.publicUrl\}\)\)/);
  assert.match(commerce, /update neon_auth\."user" set image=\$2/);
});
