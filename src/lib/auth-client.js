import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;

export const authClient = authUrl
  ? createAuthClient(authUrl, {
      // Lama Market and Neon Auth are on different origins. Send the
      // HTTP-only Neon session cookie with every auth request.
      adapter: BetterAuthReactAdapter({
        fetchOptions: { credentials: "include" },
      }),
    })
  : null;

let accessTokenRequest = null;

function getSessionJwt(session) {
  const token = session?.data?.session?.token || session?.data?.session?.access_token;
  return typeof token === "string" && token.trim() ? token : null;
}

async function readFreshSession() {
  const result = await authClient.getSession({
    fetchOptions: { headers: { "X-Force-Fetch": "true" } },
  });
  if (result.error) {
    throw new Error(result.error.message || "Impossible de vérifier votre session Neon.");
  }
  if (!result.data?.user || !result.data?.session) {
    throw new Error("Session expirée. Reconnectez-vous.");
  }
  return result;
}

async function requestAccessToken() {
  // Managed Better Auth includes the signed JWT in the fresh session.
  // Prefer it; keep token() as a compatibility fallback for SDK versions
  // that return the JWT through the dedicated endpoint instead.
  let session = await readFreshSession();
  let token = getSessionJwt(session);
  if (token) return token;

  let tokenResult = await authClient.token();
  if (!tokenResult.error && typeof tokenResult.data?.token === "string" && tokenResult.data.token) {
    return tokenResult.data.token;
  }

  // One controlled retry handles sign-in/session refresh races.
  session = await readFreshSession();
  token = getSessionJwt(session);
  if (token) return token;

  tokenResult = await authClient.token();
  if (!tokenResult.error && typeof tokenResult.data?.token === "string" && tokenResult.data.token) {
    return tokenResult.data.token;
  }

  throw new Error(
    tokenResult.error?.message ||
    "Votre session Neon est active, mais aucun jeton JWT n'a été fourni. Vérifiez la configuration Neon Auth.",
  );
}

export async function getAccessToken() {
  if (!authClient) throw new Error("L'authentification Neon n'est pas configurée.");
  if (!accessTokenRequest) accessTokenRequest = requestAccessToken();
  const currentRequest = accessTokenRequest;
  try {
    return await currentRequest;
  } finally {
    if (accessTokenRequest === currentRequest) accessTokenRequest = null;
  }
}

// Neon Auth exposes its managed email-OTP endpoints through the Better Auth client.
const managedClient = authClient;
export const emailOtp = managedClient ? {
  sendVerificationOtp: (email, type) =>
    managedClient.emailOtp.sendVerificationOtp({ email, type }),
  verifyEmail: (email, otp) =>
    managedClient.emailOtp.verifyEmail({ email, otp }),
  forgetPassword: (email) =>
    managedClient.emailOtp.requestPasswordReset({ email }),
  resetPassword: (email, otp, password) =>
    managedClient.emailOtp.resetPassword({ email, otp, password }),
} : null;
