import crypto from "node:crypto";
import {
  ALLOWED_USER_ID,
  AUTH_TELEGRAM_AUTO_SSO,
  AUTH_TELEGRAM_OIDC_ENABLED,
  OIDC_ALLOWED_EMAILS,
  OIDC_ALLOWED_GROUPS,
  OIDC_CLIENT_ID,
  OIDC_CLIENT_SECRET,
  OIDC_ENABLED,
  OIDC_ISSUER_URL,
  OIDC_PROVIDER_NAME,
  OIDC_SCOPES,
  SESSION_SECRET,
  TELEGRAM_OIDC_CLIENT_ID,
  TELEGRAM_OIDC_CLIENT_SECRET,
  TELEGRAM_OIDC_ISSUER_URL,
  TELEGRAM_OIDC_PROVIDER_NAME,
  TELEGRAM_OIDC_SCOPES,
} from "./config.js";
import { hasCachedUser } from "./auth.js";

const discoveryCache = new Map();
const jwksCache = new Map();
const txStore = new Map();
const CACHE_TTL_MS = 3600 * 1000;
const TX_TTL_MS = 600 * 1000;

function base64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64urlDecode(str) {
  const norm = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 ? "=".repeat(4 - (norm.length % 4)) : "";
  return Buffer.from(norm + pad, "base64");
}

export function getProviderConfig(provider) {
  const id = String(provider || "").toLowerCase();
  if (id === "telegram") {
    return {
      id: "telegram",
      name: TELEGRAM_OIDC_PROVIDER_NAME,
      issuer: TELEGRAM_OIDC_ISSUER_URL,
      clientId: TELEGRAM_OIDC_CLIENT_ID,
      clientSecret: TELEGRAM_OIDC_CLIENT_SECRET,
      scopes: TELEGRAM_OIDC_SCOPES,
      enabled: Boolean(AUTH_TELEGRAM_OIDC_ENABLED && TELEGRAM_OIDC_ISSUER_URL && TELEGRAM_OIDC_CLIENT_ID),
    };
  }
  if (id === "ha") {
    return {
      id: "ha",
      name: OIDC_PROVIDER_NAME,
      issuer: OIDC_ISSUER_URL,
      clientId: OIDC_CLIENT_ID,
      clientSecret: OIDC_CLIENT_SECRET,
      scopes: OIDC_SCOPES,
      enabled: Boolean(OIDC_ENABLED && OIDC_ISSUER_URL && OIDC_CLIENT_ID),
    };
  }
  return null;
}

export function getConfiguredProviders() {
  const list = [];
  for (const id of ["telegram", "ha"]) {
    const cfg = getProviderConfig(id);
    if (cfg && cfg.enabled) {
      list.push({
        id: cfg.id,
        name: cfg.name,
        issuer_url: cfg.issuer,
        login_path: `/api/auth/oidc/${cfg.id}/login`,
      });
    }
  }
  return list;
}

export function getOidcPublicConfig() {
  const tg = getProviderConfig("telegram");
  const ha = getProviderConfig("ha");
  return {
    enabled: Boolean(ha?.enabled),
    provider_name: ha?.name || "Home Assistant SSO",
    telegram_oidc_enabled: Boolean(tg?.enabled),
    telegram_auto_sso: Boolean(tg?.enabled && AUTH_TELEGRAM_AUTO_SSO),
    oidc_providers: getConfiguredProviders(),
  };
}

export function resolveRequestOrigin(req, fallbackUrl) {
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || "https";
  const host =
    String(req.headers["x-forwarded-host"] || "").split(",")[0].trim() ||
    String(req.headers.host || "").split(",")[0].trim();
  if (host) return `${proto}://${host}`.replace(/\/+$/, "");
  return (fallbackUrl || "").replace(/\/+$/, "");
}

async function getDiscovery(providerId) {
  const cfg = getProviderConfig(providerId);
  if (!cfg || !cfg.issuer) throw new Error(`Unknown or unconfigured provider: ${providerId}`);
  const now = Date.now();
  const cached = discoveryCache.get(cfg.issuer);
  if (cached && cached.exp > now) return cached.doc;
  const resp = await fetch(`${cfg.issuer}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) throw new Error(`OIDC discovery HTTP ${resp.status}`);
  const doc = await resp.json();
  discoveryCache.set(cfg.issuer, { exp: now + CACHE_TTL_MS, doc });
  return doc;
}

async function getJwks(jwksUri, forceRefresh = false) {
  const now = Date.now();
  const cached = jwksCache.get(jwksUri);
  if (cached && !forceRefresh && cached.exp > now) return cached.jwks;
  const resp = await fetch(jwksUri, { headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error(`JWKS HTTP ${resp.status}`);
  const jwks = await resp.json();
  jwksCache.set(jwksUri, { exp: now + CACHE_TTL_MS, jwks });
  return jwks;
}

export function verifyJwtWithJwk(token, jwk, { issuer, audience, nonce }) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const header = JSON.parse(base64urlDecode(parts[0]).toString("utf8"));
  const payload = JSON.parse(base64urlDecode(parts[1]).toString("utf8"));
  const signedData = Buffer.from(`${parts[0]}.${parts[1]}`);
  const sig = base64urlDecode(parts[2]);

  const alg = header.alg;
  const pubKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  let verified = false;
  if (alg === "RS256" || alg === "RS384" || alg === "RS512") {
    const hash = alg === "RS256" ? "RSA-SHA256" : alg === "RS384" ? "RSA-SHA384" : "RSA-SHA512";
    verified = crypto.verify(hash, signedData, pubKey, sig);
  } else if (alg === "ES256" || alg === "ES384" || alg === "ES512") {
    const hash = alg === "ES256" ? "sha256" : alg === "ES384" ? "sha384" : "sha512";
    verified = crypto.verify(hash, signedData, { key: pubKey, dsaEncoding: "ieee-p1363" }, sig);
  } else if (alg === "EdDSA") {
    verified = crypto.verify(null, signedData, pubKey, sig);
  } else {
    throw new Error(`Unsupported JWT algorithm: ${alg}`);
  }
  if (!verified) throw new Error("JWT signature verification failed");

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp + 60 < now) throw new Error("JWT expired");
  if (issuer && String(payload.iss || "").replace(/\/+$/, "") !== issuer.replace(/\/+$/, "")) {
    throw new Error("JWT issuer mismatch");
  }
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (audience && !aud.includes(audience)) throw new Error("JWT audience mismatch");
  if (nonce && payload.nonce !== nonce) throw new Error("JWT nonce mismatch");
  return payload;
}

export async function buildAuthorizeUrl(providerId, redirectUri) {
  const cfg = getProviderConfig(providerId);
  if (!cfg || !cfg.enabled) throw new Error(`OIDC provider '${providerId}' is not enabled`);
  const doc = await getDiscovery(providerId);
  const now = Date.now();
  for (const [k, v] of txStore.entries()) {
    if (v.exp < now) txStore.delete(k);
  }
  const state = base64url(crypto.randomBytes(24));
  const nonce = base64url(crypto.randomBytes(24));
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  txStore.set(state, { providerId, redirectUri, verifier, nonce, exp: now + TX_TTL_MS });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    scope: cfg.scopes,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const sep = doc.authorization_endpoint.includes("?") ? "&" : "?";
  return `${doc.authorization_endpoint}${sep}${params.toString()}`;
}

export async function exchangeCodeForClaims(providerId, code, state) {
  const tx = txStore.get(state);
  txStore.delete(state);
  if (!tx || tx.exp < Date.now() || tx.providerId !== providerId) {
    throw new Error("Invalid or expired OIDC state");
  }
  const cfg = getProviderConfig(providerId);
  if (!cfg || !cfg.enabled) throw new Error(`OIDC provider '${providerId}' is not enabled`);
  const doc = await getDiscovery(providerId);

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: tx.redirectUri,
    client_id: cfg.clientId,
    code_verifier: tx.verifier,
  });
  if (cfg.clientSecret) form.set("client_secret", cfg.clientSecret);

  const resp = await fetch(doc.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: form.toString(),
  });
  if (!resp.ok) throw new Error(`Token exchange failed (HTTP ${resp.status})`);
  const tokens = await resp.json();
  const idToken = tokens.id_token;
  if (!idToken) throw new Error("Token response missing id_token");

  const header = JSON.parse(base64urlDecode(idToken.split(".")[0]).toString("utf8"));
  let jwks = await getJwks(doc.jwks_uri);
  let jwk = (jwks.keys || []).find((k) => !header.kid || k.kid === header.kid);
  if (!jwk) {
    jwks = await getJwks(doc.jwks_uri, true);
    jwk = (jwks.keys || []).find((k) => !header.kid || k.kid === header.kid);
  }
  if (!jwk) throw new Error("Matching JWKS key not found");
  return verifyJwtWithJwk(idToken, jwk, {
    issuer: doc.issuer,
    audience: cfg.clientId,
    nonce: tx.nonce,
  });
}

export function resolveAuthorizedUserId(providerId, claims) {
  if (providerId === "telegram") {
    const tgId = String(claims.id || "").trim();
    if (!tgId) return null;
    if (ALLOWED_USER_ID.includes(tgId) || hasCachedUser(tgId)) return tgId;
    return null;
  }
  const email = String(claims.email || "").trim().toLowerCase();
  const groups = Array.isArray(claims.groups) ? claims.groups.map((g) => String(g).toLowerCase()) : [];
  if (OIDC_ALLOWED_EMAILS.length > 0 && !OIDC_ALLOWED_EMAILS.includes(email)) return null;
  if (OIDC_ALLOWED_GROUPS.length > 0 && groups.length > 0 && !OIDC_ALLOWED_GROUPS.some((g) => groups.includes(g))) {
    return null;
  }
  return ALLOWED_USER_ID[0] || null;
}

export function _stateSecretPresent() {
  return Boolean(SESSION_SECRET);
}
