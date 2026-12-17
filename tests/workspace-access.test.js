import test from "node:test";
import assert from "node:assert/strict";
import { getWorkspaceRedirect, getWorkspaceDestination } from "../src/lib/workspace-access.js";

test("an active employee is confined to the assigned team workspace", () => {
  for (const role of ["manager", "cashier", "inventory", "fulfillment", "catalog_editor"]) {
    const access = { primaryRole: role, destination: "/equipe" };
    assert.equal(getWorkspaceDestination(access), "/equipe");
    assert.equal(getWorkspaceRedirect("/equipe", access), null);
    assert.equal(getWorkspaceRedirect("/espace", access), null);
    for (const path of ["/", "/panier", "/commandes", "/compte", "/paiement", "/annonce", "/admin", "/livreur"]) {
      assert.equal(getWorkspaceRedirect(path, access), "/equipe", role + " must not open " + path);
    }
  }
});

test("administrators and couriers are confined to their dedicated workspaces", () => {
  assert.equal(getWorkspaceRedirect("/", { primaryRole: "admin" }), "/admin");
  assert.equal(getWorkspaceRedirect("/admin", { primaryRole: "admin" }), null);
  assert.equal(getWorkspaceRedirect("/equipe", { primaryRole: "admin" }), "/admin");
  assert.equal(getWorkspaceRedirect("/", { primaryRole: "courier" }), "/livreur");
  assert.equal(getWorkspaceRedirect("/livreur", { primaryRole: "courier" }), null);
  assert.equal(getWorkspaceRedirect("/panier", { primaryRole: "courier" }), "/livreur");
});

test("a customer with no active team membership stays in the public storefront", () => {
  const access = { primaryRole: "customer", destination: "/" };
  assert.equal(getWorkspaceDestination(access), "/");
  for (const path of ["/", "/panier", "/commandes", "/compte", "/annonce"]) {
    assert.equal(getWorkspaceRedirect(path, access), null);
  }
  for (const path of ["/admin", "/equipe", "/livreur"]) {
    assert.equal(getWorkspaceRedirect(path, access), "/");
  }
});

test("an account without an access context does not receive a guessed role restriction", () => {
  assert.equal(getWorkspaceRedirect("/", null), null);
  assert.equal(getWorkspaceRedirect("/panier", {}), null);
});
