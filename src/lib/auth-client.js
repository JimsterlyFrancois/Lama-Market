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
  let sessionResult;
  try {
    // Managed Neon Auth returns its signed JWT in data.session.token.
    // This also lets the SDK refresh a token that is nearing expiration.
    sessionResult = await authClient.getSession();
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

  // Compatibility fallback: use the dedicated JWT endpoint only when the
  // session response did not contain a signed JWT.
  let tokenResult;
  try {
    tokenResult = await authClient.token();
  } catch (error) {
    throw new Error(error?.message || "Impossible de récupérer le jeton de connexion.");
  }

  const token = getAccessTokenFromAuthResult(tokenResult);
  if (token) return token;

  throw new Error(
    tokenResult?.error?.message ||
    "Votre session est active, mais Neon Auth n'a retourné aucun jeton JWT valide. Réessayez.",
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
