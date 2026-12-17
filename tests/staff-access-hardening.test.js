import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("configured owner admin is exempt from staff blocking and revocation markers", async () => {
  const auth = await read("../src/lib/auth.server.js");
  assert.match(auth, /select email from neon_auth\\."user" where id=\\$1/);
  assert.match(auth, /LAMA_MARKET_ADMIN_EMAIL\\?\\.trim\\(\\)\\.toLowerCase\\(\\)/);
  assert.match(auth, /isConfiguredAdmin/);
  assert.match(auth, /if \\(!isConfiguredAdmin && accessState\\.rows\\[0\\]\\?\\.staff_active === false\\)/);
  assert.match(auth, /isConfiguredAdmin \\? null : accessState\\.rows\\[0\\]\\?\\.revoked_at/);
});

test("staff access audit lookup casts only the text audit entity identifier", async () => {
  const auth = await read("../src/lib/auth.server.js");
  assert.match(auth, /entity_id=\\$1::text/);
  assert.match(auth, /where user_id=\\$1\\) as staff_active/);
  assert.match(auth, /where id=\\$1\\) as account_email/);
});

test("team management controls exist only in the guarded admin workspace", async () => {
  const staffWorkspace = await read("../src/routes/equipe.jsx");
  const admin = await read("../src/routes/admin.jsx");
  assert.doesNotMatch(staffWorkspace, /adminUpdateStaff|adminAddStaff|adminRemoveStaff|id="staff-team"/);
  assert.match(admin, /Enregistrer la tâche/);
  assert.match(admin, /window\\.confirm/);
  assert.match(admin, /adminUpdateStaff/);
  assert.match(admin, /adminRemoveStaff/);
});
