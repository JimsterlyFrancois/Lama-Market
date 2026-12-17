import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the application root checks signed-in access before displaying restricted pages", async () => {
  const root = await read("../src/routes/__root.jsx");
  for (const value of ["useLocation", "getAccessToken", "getMyAccessContext", "getWorkspaceRedirect", "routeAllowed"]) {
    assert.ok(root.includes(value), value);
  }
  assert.ok(root.includes("Par sécurité, aucune page de travail ou de vente n’est affichée"));
});

test("authentication sends each account to its server-resolved destination", async () => {
  const auth = await read("../src/routes/auth.jsx");
  const commerce = await read("../src/lib/commerce.js");
  const espace = await read("../src/routes/espace.jsx");
  assert.ok(auth.includes('navigate({to:access.destination||"/",replace:true})'));
  assert.ok(commerce.includes('return { destination: "/", primaryRole: "customer" };'));
  assert.ok(espace.includes('navigate({ to: "/", replace: true })'));
});

test("removing team membership leaves the account and routes customers to the public home", async () => {
  const commerce = await read("../src/lib/commerce.js");
  const removalStart = commerce.indexOf("export const adminRemoveStaff");
  const removalEnd = commerce.indexOf("export const getCatalogPublicationWorkspace", removalStart);
  const accessStart = commerce.indexOf("export const getMyAccessContext");
  const accessEnd = commerce.indexOf("function slugifyCategory", accessStart);
  assert.ok(removalStart >= 0 && removalEnd > removalStart);
  assert.ok(accessStart >= 0 && accessEnd > accessStart);
  assert.ok(commerce.slice(removalStart, removalEnd).includes("delete from public.staff_members"));
  assert.ok(!commerce.slice(removalStart, removalEnd).includes('delete from neon_auth."user"'));
  assert.ok(commerce.slice(accessStart, accessEnd).includes('return { destination: "/", primaryRole: "customer" };'));
});
