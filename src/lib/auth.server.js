import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDb } from "./db.server";

let jwks;

function getJwks() {
  const url = process.env.NEON_AUTH_JWKS_URL;
  if (!url) throw new Error("NEON_AUTH_JWKS_URL n'est pas configurée.");
  if (!jwks) jwks = createRemoteJWKSet(new URL(url));
  return jwks;
}

export async function requireUser(token) {
  if (typeof token !== "string" || !token) {
    const error = new Error("Connectez-vous pour continuer.");
    error.status = 401;
    throw error;
  }
  const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
  if (!authBaseUrl) throw new Error("NEON_AUTH_BASE_URL n'est pas configurée.");
  // Managed Better Auth sets both iss and aud to the Auth URL origin,
  // not the full URL that includes the database/auth path.
  let authOrigin;
  try {
    authOrigin = new URL(authBaseUrl).origin;
  } catch {
    throw new Error("NEON_AUTH_BASE_URL n'est pas une URL valide.");
  }
  const { payload } = await jwtVerify(token, getJwks(), {
    algorithms: ["EdDSA"],
    issuer: authOrigin,
    audience: authOrigin,
  });
  if (typeof payload.sub !== "string") {
    const error = new Error("Session invalide.");
    error.status = 401;
    throw error;
  }
  // Audit markers invalidate JWTs minted before an administrator blocks or
  // removes a staff member. Deleting Neon Auth sessions alone does not revoke
  // a JWT that has already been issued.
  const db = getDb();
  const accessState = await db.query(
    `select
       (select email from neon_auth."user" where id=$1) as account_email,
       (select created_at from public.audit_logs where entity_type='staff_member' and entity_id=$1::text and action='staff_access_revoked' order by created_at desc limit 1) as revoked_at,
       (select is_active from public.staff_members where user_id=$1) as staff_active`,
    [payload.sub],
  );
  // The audit log stores entity_id as text; cast only this comparison value.
  // Keep UUID comparisons on the account and staff tables strongly typed.
  // The configured owner/admin identity must never be treated as an ordinary
  // staff member, even before its admin role has been materialized.
  const configuredAdminEmail = process.env.LAMA_MARKET_ADMIN_EMAIL?.trim().toLowerCase();
  const isConfiguredAdmin = Boolean(
    configuredAdminEmail &&
    accessState.rows[0]?.account_email?.toLowerCase() === configuredAdminEmail
  );
  if (!isConfiguredAdmin && accessState.rows[0]?.staff_active === false) {
    const error = new Error("L'accès à l'équipe est bloqué. Contactez l'administrateur pour le rétablir.");
    error.status = 401;
    throw error;
  }
  const revokedAt = isConfiguredAdmin ? null : accessState.rows[0]?.revoked_at;
  if (revokedAt) {
    const issuedAt = Number(payload.iat);
    const revokedAtSeconds = Math.floor(new Date(revokedAt).getTime() / 1000);
    if (!Number.isFinite(issuedAt) || issuedAt <= revokedAtSeconds) {
      const error = new Error("Cette session a été révoquée. Reconnectez-vous pour continuer.");
      error.status = 401;
      throw error;
    }
  }
  return { id: payload.sub, email: typeof payload.email === "string" ? payload.email : null };
}

export async function requireRole(token, roles) {
  const user = await requireUser(token);
  const db = getDb();
  const identity = await db.query('select email from neon_auth."user" where id=$1', [user.id]);
  const verifiedEmail = identity.rows[0]?.email;
  if (verifiedEmail && process.env.LAMA_MARKET_ADMIN_EMAIL &&
      verifiedEmail.toLowerCase() === process.env.LAMA_MARKET_ADMIN_EMAIL.toLowerCase()) {
    await db.query(
      `insert into public.user_roles(user_id,role,is_active) values($1,'admin',true) on conflict(user_id,role) do update set is_active=true where public.user_roles.is_active IS DISTINCT FROM true`,
      [user.id],
    );
  }
  const result = await db.query(
    "select role from public.user_roles where user_id=$1 and is_active=true",
    [user.id],
  );
  const userRoles = result.rows.map((row) => row.role);
  if (!roles.some((role) => userRoles.includes(role))) {
    const error = new Error("Vous n'avez pas l'autorisation d'effectuer cette action.");
    error.status = 403;
    throw error;
  }
  return { ...user, roles: userRoles };
}

export async function ensureCustomer(token) {
  const user = await requireUser(token);
  const db = getDb();
  await db.query(
    "insert into public.user_roles(user_id,role) values($1,'customer') on conflict(user_id,role) do nothing",
    [user.id],
  );
  await db.query(
    "insert into public.customer_profiles(user_id) values($1) on conflict(user_id) do nothing",
    [user.id],
  );
  await db.query(
    "insert into public.carts as existing_cart(user_id) values($1) on conflict(user_id) do update set status='active',updated_at=now() where existing_cart.status<>'active'",
    [user.id],
  );
  return user;
}
