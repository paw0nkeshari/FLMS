/**
 * Input validation, MIME + Binary Magic-Byte checks, Path Confinement,
 * and unpredictable Object Key generation for R2 private storage.
 */

export const CAMERA_ONLY_CATEGORIES = Object.freeze([
  'LIVE_PROFILE_PHOTO',
  'LIVE_BUSINESS_PHOTO'
]);

export const KYC_CATEGORIES = Object.freeze([
  'PAN_CARD',
  'AADHAAR_FRONT',
  'AADHAAR_BACK',
  'ADDRESS_PROOF'
]);

export const ALLOWED_MEDIA_CATEGORIES = new Set([
  ...CAMERA_ONLY_CATEGORIES,
  ...KYC_CATEGORIES
]);

const MIME_TO_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf'
});

export function validateLeadId(rawLeadId) {
  const leadId = String(rawLeadId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(leadId)) {
    const err = new Error('Invalid or missing leadId parameter.');
    err.code = 'INVALID_LEAD_ID';
    err.status = 400;
    throw err;
  }
  return leadId;
}

export function validateMediaCategory(rawCategory) {
  const category = String(rawCategory || '').trim().toUpperCase();
  if (!ALLOWED_MEDIA_CATEGORIES.has(category)) {
    const err = new Error(`Unsupported mediaCategory "${category || 'empty'}".`);
    err.code = 'INVALID_MEDIA_CATEGORY';
    err.status = 400;
    throw err;
  }
  return category;
}

export function validateContentTypeForCategory(rawContentType, category) {
  const contentType = String(rawContentType || '').split(';')[0].trim().toLowerCase();
  if (!MIME_TO_EXT[contentType]) {
    const err = new Error(
      `Unsupported content type "${contentType || 'unknown'}". Allowed: image/jpeg, image/png, image/webp, application/pdf.`
    );
    err.code = 'UNSUPPORTED_MEDIA_TYPE';
    err.status = 415;
    throw err;
  }
  if (CAMERA_ONLY_CATEGORIES.includes(category) && contentType === 'application/pdf') {
    const err = new Error(`Live photo category ${category} accepts only image formats.`);
    err.code = 'UNSUPPORTED_MEDIA_TYPE';
    err.status = 415;
    throw err;
  }
  return contentType;
}

export function matchesMagicBytes(bytes, contentType) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return false;
  switch (contentType) {
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png':
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case 'image/webp':
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case 'application/pdf':
      return (
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d
      );
    default:
      return false;
  }
}

export function generateUnpredictableObjectKey(leadId, category, contentType, nowMs = Date.now()) {
  const safeLeadId = validateLeadId(leadId);
  const safeCat = validateMediaCategory(category);
  const ext = MIME_TO_EXT[contentType] || 'bin';
  const randBytes = new Uint8Array(16);
  crypto.getRandomValues(randBytes);
  const token = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `leads/${safeLeadId}/${safeCat}/${nowMs}_${token}.${ext}`;
}

/**
 * Strictly confines object keys to leads/{leadId}/<safe-subpath>.
 * Blocks path traversal, URL-encoded dots, backslashes, leading slashes, and non-lead prefixes (e.g. users/...).
 */
export function validateObjectKeyForLead(rawKey, rawLeadId) {
  const leadId = validateLeadId(rawLeadId);
  let decoded;
  try {
    decoded = decodeURIComponent(String(rawKey || '').trim());
  } catch {
    const err = new Error('Malformed objectKey encoding.');
    err.code = 'INVALID_OBJECT_KEY';
    err.status = 400;
    throw err;
  }

  const key = decoded.replace(/^\/+/, '');
  if (
    !key ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('\0') ||
    key.startsWith('users/') ||
    key.includes('/users/')
  ) {
    const err = new Error('Path traversal or restricted object prefix rejected.');
    err.code = 'FORBIDDEN_OBJECT_PATH';
    err.status = 403;
    throw err;
  }

  const expectedPrefix = `leads/${leadId}/`;
  if (!key.startsWith(expectedPrefix)) {
    const err = new Error('Object key does not belong to the requested lead.');
    err.code = 'CROSS_LEAD_OBJECT_FORBIDDEN';
    err.status = 403;
    throw err;
  }

  const remainder = key.slice(expectedPrefix.length);
  if (!/^[A-Za-z0-9_.\-/]{3,200}$/.test(remainder) || remainder.includes('//')) {
    const err = new Error('Object key contains disallowed characters.');
    err.code = 'INVALID_OBJECT_KEY';
    err.status = 400;
    throw err;
  }

  return key;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
