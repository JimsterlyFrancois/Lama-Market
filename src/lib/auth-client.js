import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";
import {
  getAccessTokenFromAuthResult,
  getAccessTokenFromSessionResult,
} from "./auth-token";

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

async function requestAccessToken() {
  let lastTokenError = null;

  async function readTokenEndpoint() {
    try {
      const result = await authClient.token();
      if (result?.error) lastTokenError = result.error;
      return getAccessTokenFromAuthResult(result);
    } catch (error) {
      lastTokenError = error;
      return null;
    }
  }

  // First use the dedicated Managed Auth JWT endpoint.
  let token = await readTokenEndpoint();
  if (token) return token;

  // A session may already be established even when the token endpoint
  // has not returned its JWT. Force a fresh session request (not a cached
  // result): the Neon adapter copies the signed JWT from set-auth-jwt into
  // session.token when the Auth service supplies it.
  let sessionResult;
  try {
    sessionResult = await authClient.getSession({
      fetchOptions: { headers: { "X-Force-Fetch": "1" } },
    });
  } catch (error) {
    throw new Error(error?.message || "Impossible de vérifier votre connexion pour le moment.");
  }

  if (sessionResult?.error) {
    throw new Error(sessionResult.error.message || "Impossible de vérifier votre connexion pour le moment.");
  }
  if (!sessionResult?.data?.user || !sessionResult?.data?.session) {
    throw new Error("Votre connexion n'est plus active. Reconnectez-vous pour continuer.");
  }

  const sessionToken = getAccessTokenFromSessionResult(sessionResult);
  if (sessionToken) return sessionToken;

  // Retry once after refreshing the session. Never send the opaque
  // Better Auth session identifier as a bearer token.
  token = await readTokenEndpoint();
  if (token) return token;

  throw new Error(
    lastTokenError?.message ||
    "Votre session est active, mais Neon Auth n'a pas retourné de jeton JWT. Réessayez.",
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
    managedClient.emailOtp.resetPassword({ email, otp, newPassword: password }),
} : null;
