import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL;

export const authClient = authUrl
  ? createAuthClient(authUrl, { adapter: BetterAuthReactAdapter() })
  : null;

let accessTokenRequest = null;

async function requestAccessToken() {
  // Force Neon Auth to revalidate/refresh its cookie session before asking
  // the JWT endpoint. The opaque session cookie itself is never used as a JWT.
  const session = await authClient.getSession({
    fetchOptions: { headers: { "X-Force-Fetch": "true" } },
  });
  if (session.error) {
    throw new Error(session.error.message || "Impossible de vérifier votre session Neon.");
  }
  if (!session.data?.user) {
    throw new Error("Session expirée. Reconnectez-vous.");
  }

  let result = await authClient.token();
  if (!result.error && result.data?.token) return result.data.token;

  // One controlled retry handles a JWT that was not ready immediately after
  // sign-in or a session refresh that raced with another auth request.
  const refreshedSession = await authClient.getSession({
    fetchOptions: { headers: { "X-Force-Fetch": "true" } },
  });
  if (refreshedSession.error) {
    throw new Error(refreshedSession.error.message || "Impossible d'actualiser votre session.");
  }
  if (!refreshedSession.data?.user) {
    throw new Error("Session expirée. Reconnectez-vous.");
  }

  result = await authClient.token();
  if (result.error || !result.data?.token) {
    throw new Error(
      result.error?.message ||
      "La session est active, mais le jeton d'accès n'a pas pu être récupéré. Réessayez.",
    );
  }
  return result.data.token;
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
