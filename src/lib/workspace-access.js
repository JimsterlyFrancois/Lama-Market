const STAFF_WORKSPACE_ROLES = new Set(["manager","cashier","inventory","fulfillment","catalog_editor"]);
const RESTRICTED_WORKSPACES = {
  admin: { destination: "/admin", allowed: ["/admin", "/espace"] },
  staff: { destination: "/equipe", allowed: ["/equipe", "/espace"] },
  courier: { destination: "/livreur", allowed: ["/livreur", "/espace"] },
};

export function getWorkspaceRedirect(pathname, access) {
  const role = access?.primaryRole;
  let policy = null;
  if (role === "admin") policy = RESTRICTED_WORKSPACES.admin;
  else if (STAFF_WORKSPACE_ROLES.has(role)) policy = RESTRICTED_WORKSPACES.staff;
  else if (role === "courier") policy = RESTRICTED_WORKSPACES.courier;
  if (policy) return policy.allowed.includes(pathname) ? null : policy.destination;
  if (role === "customer" && ["/admin", "/equipe", "/livreur"].includes(pathname)) return "/";
  return null;
}

export function getWorkspaceDestination(access) {
  const role = access?.primaryRole;
  if (role === "admin") return "/admin";
  if (STAFF_WORKSPACE_ROLES.has(role)) return "/equipe";
  if (role === "courier") return "/livreur";
  return "/";
}
