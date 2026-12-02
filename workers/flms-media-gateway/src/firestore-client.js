/**
 * Firestore REST API Client for FLMS Named Database inside Cloudflare Workers.
 * Uses the verified caller's Firebase ID Token so Firestore Security Rules apply concurrently.
 */

export const DEFAULT_PROJECT_ID = 'gen-lang-client-0724026716';
export const DEFAULT_DATABASE_ID =
  'ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270';

export function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const values = val.arrayValue?.values || [];
    return values.map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields || {});
  }
  return null;
}

export function decodeFirestoreFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

export function createFirestoreRestReader({
  projectId = DEFAULT_PROJECT_ID,
  databaseId = DEFAULT_DATABASE_ID,
  idToken,
  fetchFn = fetch
}) {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;

  async function getDoc(docPath) {
    const cleanPath = String(docPath || '').replace(/^\/+/, '');
    const res = await fetchFn(`${baseUrl}/${cleanPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`
      }
    });
    if (res.status === 404) {
      return null;
    }
    if (res.status === 403 || res.status === 401) {
      const err = new Error(`Firestore read denied on ${cleanPath}`);
      err.code = 'FIRESTORE_PERMISSION_DENIED';
      err.status = 403;
      throw err;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Firestore read failed (${res.status}): ${text.slice(0, 180)}`);
      err.code = 'FIRESTORE_ERROR';
      err.status = 502;
      throw err;
    }
    const json = await res.json();
    return decodeFirestoreFields(json.fields || {});
  }

  async function listCollection(collectionPath, pageSize = 50) {
    const cleanPath = String(collectionPath || '').replace(/^\/+/, '');
    const res = await fetchFn(`${baseUrl}/${cleanPath}?pageSize=${pageSize}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`
      }
    });
    if (res.status === 404) return [];
    if (res.status === 403 || res.status === 401) {
      const err = new Error(`Firestore list denied on ${cleanPath}`);
      err.code = 'FIRESTORE_PERMISSION_DENIED';
      err.status = 403;
      throw err;
    }
    if (!res.ok) {
      return [];
    }
    const json = await res.json();
    return (json.documents || []).map((doc) => {
      const parts = String(doc.name || '').split('/');
      return {
        id: parts[parts.length - 1] || '',
        ...decodeFirestoreFields(doc.fields || {})
      };
    });
  }

  return {
    getDoc,
    listCollection
  };
}
