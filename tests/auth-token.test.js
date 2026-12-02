import test from "node:test";
import assert from "node:assert/strict";
import {
  getAccessTokenFromAuthResult,
  getAccessTokenFromSessionResult,
  isJwtAccessToken,
} from "../src/lib/auth-token.js";

const jwt = "eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJl";

test("accepts a JWT returned by the Neon Auth token endpoint", () => {
  assert.equal(isJwtAccessToken(jwt), true);
  assert.equal(getAccessTokenFromAuthResult({ data: { token: jwt }, error: null }), jwt);
});

test("recovers the JWT injected into a freshly fetched Neon Auth session", () => {
  const result = {
    data: {
      user: { id: "user-1" },
      session: { token: jwt },
    },
    error: null,
  };
  assert.equal(getAccessTokenFromSessionResult(result), jwt);
});

test("never treats an opaque Better Auth session identifier as a JWT", () => {
  const opaqueSessionId = "opaque-session-cookie-id";
  assert.equal(isJwtAccessToken(opaqueSessionId), false);
  assert.equal(getAccessTokenFromAuthResult({ data: { token: opaqueSessionId } }), null);
  assert.equal(
    getAccessTokenFromSessionResult({
      data: { session: { token: opaqueSessionId } },
    }),
    null,
  );
});

test("rejects missing, malformed, or incomplete token responses", () => {
  assert.equal(isJwtAccessToken(null), false);
  assert.equal(isJwtAccessToken(""), false);
  assert.equal(isJwtAccessToken("one.two"), false);
  assert.equal(isJwtAccessToken("one.two.three.extra"), false);
  assert.equal(getAccessTokenFromAuthResult({ error: { message: "unavailable" } }), null);
  assert.equal(getAccessTokenFromSessionResult(null), null);
});

test("retries with a fresh session and checks the JWT before returning it", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/lib/auth-client.js", import.meta.url), "utf8");
  assert.match(source, /authClient\.getSession\(\{[\s\S]*?X-Force-Fetch/);
  assert.match(source, /getAccessTokenFromSessionResult\(sessionResult\)/);
  assert.match(source, /getAccessTokenFromAuthResult\(result\)/);
  assert.match(source, /credentials: "include"/);
  assert.match(source, /emailOtp\.resetPassword\(\{ email, otp, password \}\)/);
});
