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

async function requestAccessToken() {
  // Neon Managed Auth issues a short-lived JWT through token(). The
  // Better Auth session.token field is an opaque cookie identifier, not a JWT.
  let tokenResult;
  try {
    tokenResult = await authClient.token();
  } catch {
    tokenResult = null;
  }
  if (!tokenResult?.error && typeof tokenResult?.data?.token === "string" && tokenResult.data.token) {
    return tokenResult.data.token;
  }

  // Check the persistent browser session before telling the user to sign in again.
  let sessionResult;
  try {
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

  // A brief retry covers token/session propagation immediately after sign-in.
  try {
    tokenResult = await authClient.token();
  } catch (error) {
    throw new Error(error?.message || "Impossible de renouveler votre jeton de connexion.");
  }
  if (!tokenResult.error && typeof tokenResult.data?.token === "string" && tokenResult.data.token) {
    return tokenResult.data.token;
  }

  throw new Error(
    tokenResult.error?.message ||
    "Votre connexion est active, mais le service n'a pas fourni de jeton. Réessayez.",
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
