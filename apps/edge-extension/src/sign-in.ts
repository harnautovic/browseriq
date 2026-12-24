import * as oauth from "oauth4webapi";

export async function signIn(tenant: string, clientId: string, audience: string) {
  const authority = `https://login.microsoftonline.com/${tenant}`;
  const issuer = new URL(`${authority}/v2.0`);
  const client = { client_id: clientId, id_token_signed_response_alg: "RS256" };
  const redirect = chrome.identity.getRedirectURL("callback");
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const verifier = oauth.generateRandomCodeVerifier();
  const authorize = new URL(`${authority}/oauth2/v2.0/authorize`);
  authorize.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: "code", response_mode: "query",
    scope: `openid api://${audience}/Devices.Connect`, state, nonce,
    code_challenge_method: "S256", code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    prompt: "select_account",
  }).toString();
  const result = await chrome.identity.launchWebAuthFlow({ url: authorize.href, interactive: true });
  if (!result) throw new Error("Sign-in cancelled.");
  const callback = new URL(result);
  const parameters = callback.searchParams;
  if (callback.hash || result.split("?")[0] !== redirect) throw new Error("Unexpected sign-in redirect.");
  const metadata = await oauth.discoveryRequest(issuer, { signal: AbortSignal.timeout(8000) });
  const server = await oauth.processDiscoveryResponse(issuer, metadata);
  if (server.token_endpoint !== `${authority}/oauth2/v2.0/token` ||
      !server.jwks_uri || new URL(server.jwks_uri).origin !== issuer.origin) {
    throw new Error("Unexpected sign-in provider.");
  }
  const code = oauth.validateAuthResponse(server, client, parameters, state);
  const response = await oauth.authorizationCodeGrantRequest(server, client, oauth.None(), code, redirect, verifier,
    { signal: AbortSignal.timeout(10_000) });
  const tokens = await oauth.processAuthorizationCodeResponse(server, client, response, {
    expectedNonce: nonce, requireIdToken: true,
  });
  await oauth.validateApplicationLevelSignature(server, response, { signal: AbortSignal.timeout(8000) });
  if (tokens.token_type !== "bearer" || !tokens.expires_in || tokens.expires_in < 60) {
    throw new Error("No usable sign-in.");
  }
  return { token: tokens.access_token, expiresAt: Date.now() + Math.min(tokens.expires_in, 3600) * 1000 };
}
