import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

export const READ_SCOPE = "Bookmarks.Read";

export const authorityConfig = z.object({
  ENTRA_TENANT_ID: z.guid(),
  ENTRA_API_AUDIENCE: z.guid(),
});
export const identityConfig = authorityConfig.extend({
  PLUGIN_CLIENT_ID: z.guid(),
});

export type Authority = z.infer<typeof authorityConfig>;
export type IdentityConfig = z.infer<typeof identityConfig>;

export interface Principal {
  readonly tenantId: string;
  readonly objectId: string;
  readonly expiresAt: number;
}

export function requestBudget() {
  const usage = new Map<string, number>();
  let reset = Date.now() + 60_000;
  return ({ tenantId, objectId }: Principal) => {
    if (Date.now() >= reset) {
      usage.clear();
      reset = Date.now() + 60_000;
    }
    const id = `${tenantId}:${objectId}`;
    const count = usage.get(id) ?? 0;
    if (count >= 60 || (!count && usage.size >= 1000)) return false;
    usage.set(id, count + 1);
    return true;
  };
}

export function issuer(config: Authority) {
  return `https://login.microsoftonline.com/${config.ENTRA_TENANT_ID}/v2.0`;
}

export async function discoverKeys(config: Authority) {
  const authority = issuer(config);
  const response = await fetch(`${authority}/.well-known/openid-configuration`, {
    redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Entra discovery unavailable.");
  const metadata = z.object({
    issuer: z.literal(authority),
    jwks_uri: z.url(),
  }).parse(await response.json());
  const keys = new URL(metadata.jwks_uri);
  if (keys.origin !== new URL(authority).origin || keys.username || keys.password) {
    throw new Error("Unexpected Entra signing key endpoint.");
  }
  return createRemoteJWKSet(keys, { timeoutDuration: 5000 });
}

function accessToken(config: Authority, keys: JWTVerifyGetKey) {
  const claims = z.object({
    ver: z.literal("2.0"),
    tid: z.literal(config.ENTRA_TENANT_ID),
    oid: z.guid(),
    aud: z.literal(config.ENTRA_API_AUDIENCE),
    azp: z.guid(),
    exp: z.int().positive(),
    iat: z.int().positive(),
    scp: z.string().min(1).optional(),
    idtyp: z.enum(["user", "app"]).optional(),
  });
  return async (authorization: string | undefined): Promise<z.infer<typeof claims> | 401> => {
    const token = /^Bearer ([^\s,]+)$/i.exec(authorization ?? "")?.[1];
    if (!token) return 401;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: issuer(config), audience: config.ENTRA_API_AUDIENCE,
        algorithms: ["RS256"], requiredClaims: ["exp", "iat", "nbf"],
      });
      const parsed = claims.safeParse(payload);
      if (!parsed.success) return 401;
      const { exp, iat } = parsed.data;
      if (iat > Date.now() / 1000 || iat >= exp) return 401;
      return parsed.data;
    } catch (error) {
      if (error instanceof errors.JWTInvalid || error instanceof errors.JWTClaimValidationFailed ||
          error instanceof errors.JWTExpired || error instanceof errors.JWSInvalid ||
          error instanceof errors.JWSSignatureVerificationFailed || error instanceof errors.JWKSNoMatchingKey ||
          error instanceof errors.JOSEAlgNotAllowed || error instanceof errors.JOSENotSupported) return 401;
      throw error;
    }
  };
}

export function delegatedVerifier(config: Authority, keys: JWTVerifyGetKey, clientId: string, scope: string) {
  const verify = accessToken(config, keys);
  return async (authorization: string | undefined): Promise<Principal | 401 | 403> => {
    const token = await verify(authorization);
    if (token === 401 || token.azp !== clientId || !token.scp || token.idtyp === "app") return 401;
    if (!token.scp.split(" ").includes(scope)) return 403;
    return { tenantId: token.tid, objectId: token.oid, expiresAt: token.exp * 1000 };
  };
}

export function serviceVerifier(config: Authority, keys: JWTVerifyGetKey, principalId: string) {
  const verify = accessToken(config, keys);
  return async (authorization: string | undefined) => {
    const token = await verify(authorization);
    return token !== 401 && token.idtyp === "app" && !token.scp && token.oid === principalId;
  };
}
