const JWT_SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * Accept only compact signed JWTs. A plain Better Auth session identifier
 * must never be sent to API routes as a bearer JWT.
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
 * Neon Managed Auth exposes the signed JWT in data.session.token after
 * getSession(). Reject non-JWT session identifiers rather than using them.
 */
export function getAccessTokenFromSessionResult(result) {
  const token = result?.data?.session?.token;
  return isJwtAccessToken(token) ? token : null;
}
