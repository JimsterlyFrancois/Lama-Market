import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("ADM can save an explicit task change and sees separate block and removal actions", async () => {
  const admin = await read("../src/routes/admin.jsx");
  assert.match(admin, /staffRoleDrafts/);
  assert.match(admin, /Enregistrer la tâche/);
  assert.match(admin, /Bloquer l'accès/);
  assert.match(admin, /Réactiver l'accès/);
  assert.match(admin, /Retirer de l'équipe/);
  assert.match(admin, /window\.confirm/);
  assert.match(admin, /adminRemoveStaff/);
});

test("blocking or removing a staff member revokes Neon sessions and writes an audit marker", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const auth = await read("../src/lib/auth.server.js");
  assert.match(commerce, /delete from neon_auth\.session where "userId"=\$1/);
  assert.match(commerce, /staff_access_revoked/);
  assert.match(commerce, /staff_access_blocked/);
  assert.match(commerce, /staff_removed/);
  assert.match(auth, /staff_access_revoked/);
  assert.match(auth, /payload\.iat/);
  assert.match(auth, /staff_active/);
  assert.match(auth, /L'accès à l'équipe est bloqué/);
  assert.match(auth, /Cette session a été révoquée/);
});

test("removing a team member preserves the Lama Market account and business history", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const start = commerce.indexOf("export const adminRemoveStaff");
  const end = commerce.indexOf("export const getCatalogPublicationWorkspace", start);
  assert.ok(start >= 0 && end > start);
  const remove = commerce.slice(start, end);
  assert.match(remove, /delete from public\.staff_members/);
  assert.match(remove, /accountPreserved: true/);
  assert.match(remove, /staff_member_removed/);
  assert.doesNotMatch(remove, /delete from neon_auth\."user"/);
  assert.doesNotMatch(remove, /delete from public\.(orders|products|payments|stock_movements)/);
});

test("the publication role remains in server logic but is not assignable until its production migration is applied", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const admin = await read("../src/routes/admin.jsx");
  assert.match(commerce, /\["manager","cashier","inventory","fulfillment","catalog_editor"\]\.includes\(role\)/);
  assert.match(admin, /value="catalog_editor" disabled>Publication · création de produits \(non activée dans la base de production\)/);
});
