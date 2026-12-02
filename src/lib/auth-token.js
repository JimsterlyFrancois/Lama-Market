const JWT_SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * Accept only compact signed JWTs. Better Auth's session token is otherwise
 * an opaque session identifier and must never be sent to API routes as a JWT.
 */
export function isJwtAccessToken(value) {
  if (typeof value !== "string") return false;
  const segments = value.split(".");
  return segments.length === 3 && segments.every((segment) => JWT_SEGMENT.test(segment));
}

export function getAccessTokenFromAuthResult(result) {
  const token = result?.data?.token;
  return isJwtAccessToken(token) ? token : null;
}

/**
 * Neon Auth's React adapter copies the signed set-auth-jwt response header
 * into session.token on a fresh successful session request.
 */
export function getAccessTokenFromSessionResult(result) {
  const token = result?.data?.session?.token;
  return isJwtAccessToken(token) ? token : null;
}
