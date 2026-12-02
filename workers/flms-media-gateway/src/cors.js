/**
 * Strict CORS and Security Response Helpers for FLMS Cloudflare Worker Media Gateway.
 * Never emits wildcard Access-Control-Allow-Origin on authenticated routes.
 */

export function parseAllowedOrigins(env) {
  const raw = String(env?.ALLOWED_ORIGINS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o && o !== '*');
}

export function resolveCorsHeaders(request, env) {
  const origin = String(request?.headers?.get('Origin') || '').trim().replace(/\/+$/, '');
  const allowed = parseAllowedOrigins(env);
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    Vary: 'Origin'
  };

  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] =
      'Authorization, Content-Type, X-FLMS-Lead-Id, X-FLMS-Category, X-FLMS-File-Name, X-FLMS-Sha256';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

export function jsonResponse(data, status = 200, request = null, env = {}, extraHeaders = {}) {
  const cors = resolveCorsHeaders(request, env);
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...cors,
      ...extraHeaders
    }
  });
}

export function errorResponse(
  code,
  message,
  status = 400,
  request = null,
  env = {},
  extra = {}
) {
  return jsonResponse(
    {
      ok: false,
      error: code,
      message,
      ...extra
    },
    status,
    request,
    env
  );
}
