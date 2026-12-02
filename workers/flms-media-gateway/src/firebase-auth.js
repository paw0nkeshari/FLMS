/**
 * Pure WebCrypto RS256 Firebase ID Token Verifier for Cloudflare Workers.
 * Verifies Google Secure Token JWKS signature, issuer, audience, subject, and strict expiration.
 */

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const jwksCache = {
  keysByKid: new Map(),
  expiresAtMs: 0
};

export function base64UrlToUint8Array(b64u) {
  const padded = String(b64u || '')
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(String(b64u || '').length / 4) * 4, '=');
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function decodeJwtPart(b64u) {
  const bytes = base64UrlToUint8Array(b64u);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json);
}

function parseMaxAgeSeconds(cacheControlHeader) {
  const match = String(cacheControlHeader || '').match(/max-age=(\d+)/i);
  return match ? Math.max(60, Number(match[1])) : 300;
}

async function fetchJwksKeys(env, fetchFn = fetch) {
  if (env?.TEST_JWKS_JSON) {
    const parsed =
      typeof env.TEST_JWKS_JSON === 'string'
        ? JSON.parse(env.TEST_JWKS_JSON)
        : env.TEST_JWKS_JSON;
    const map = new Map();
    for (const key of parsed?.keys || []) {
      if (key?.kid) map.set(key.kid, key);
    }
    return map;
  }

  const now = Date.now();
  if (jwksCache.keysByKid.size > 0 && now < jwksCache.expiresAtMs) {
    return jwksCache.keysByKid;
  }

  const res = await fetchFn(GOOGLE_JWKS_URL, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed with HTTP ${res.status}`);
  }
  const body = await res.json();
  const map = new Map();
  for (const key of body?.keys || []) {
    if (key?.kid) map.set(key.kid, key);
  }
  if (map.size === 0) {
    throw new Error('Google JWKS response contained zero public keys');
  }
  const ttlSec = parseMaxAgeSeconds(res.headers?.get?.('Cache-Control'));
  jwksCache.keysByKid = map;
  jwksCache.expiresAtMs = now + ttlSec * 1000;
  return map;
}

export function extractBearerToken(request) {
  const authHeader = String(request?.headers?.get('Authorization') || '').trim();
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/i);
  return match ? match[1] : null;
}

export async function verifyFirebaseIdToken(
  token,
  {
    projectId = 'gen-lang-client-0724026716',
    env = {},
    fetchFn = fetch,
    nowSec = Math.floor(Date.now() / 1000)
  } = {}
) {
  if (!token || typeof token !== 'string') {
    const err = new Error('Missing or malformed Firebase ID token.');
    err.code = 'UNAUTHENTICATED';
    err.status = 401;
    throw err;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    const err = new Error('Malformed JWT token structure.');
    err.code = 'INVALID_TOKEN';
    err.status = 401;
    throw err;
  }

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    const err = new Error('Unreadable JWT header or claims.');
    err.code = 'INVALID_TOKEN';
    err.status = 401;
    throw err;
  }

  if (header?.alg !== 'RS256' || !header?.kid) {
    const err = new Error('Token algorithm must be RS256 with a valid key ID.');
    err.code = 'INVALID_TOKEN_ALG';
    err.status = 401;
    throw err;
  }

  if (typeof payload?.exp !== 'number' || nowSec >= payload.exp) {
    const err = new Error('Firebase ID token has expired. Refresh session and retry.');
    err.code = 'TOKEN_EXPIRED';
    err.status = 401;
    throw err;
  }

  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    const err = new Error('Firebase ID token issued-at claim is invalid.');
    err.code = 'INVALID_TOKEN_IAT';
    err.status = 401;
    throw err;
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload?.aud !== projectId || payload?.iss !== expectedIssuer) {
    const err = new Error('Firebase ID token issuer or audience mismatch.');
    err.code = 'INVALID_TOKEN_AUDIENCE';
    err.status = 401;
    throw err;
  }

  if (typeof payload?.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    const err = new Error('Firebase ID token subject (uid) is missing or invalid.');
    err.code = 'INVALID_TOKEN_SUB';
    err.status = 401;
    throw err;
  }

  let keysByKid = await fetchJwksKeys(env, fetchFn);
  let jwk = keysByKid.get(header.kid);
  if (!jwk && !env?.TEST_JWKS_JSON) {
    // Key rotation fallback: invalidate cache once and retry
    jwksCache.expiresAtMs = 0;
    keysByKid = await fetchJwksKeys(env, fetchFn);
    jwk = keysByKid.get(header.kid);
  }

  if (!jwk) {
    const err = new Error('Unable to match Firebase token signing key.');
    err.code = 'UNKNOWN_SIGNING_KEY';
    err.status = 401;
    throw err;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signatureBytes = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signingInput
  );

  if (!valid) {
    const err = new Error('Firebase ID token signature verification failed.');
    err.code = 'INVALID_TOKEN_SIGNATURE';
    err.status = 401;
    throw err;
  }

  return {
    uid: payload.sub.trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    emailVerified: payload.email_verified === true,
    exp: payload.exp,
    iat: payload.iat,
    claims: payload
  };
}

export function clearJwksCacheForTesting() {
  jwksCache.keysByKid.clear();
  jwksCache.expiresAtMs = 0;
}
