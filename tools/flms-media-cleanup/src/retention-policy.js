export const DEFAULT_RETENTION_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const ELIGIBLE_PHOTO_DOC_TYPES = Object.freeze([
  'LIVE_PROFILE_PHOTO',
  'LIVE_BUSINESS_PHOTO'
]);

export const KYC_DOC_TYPES = Object.freeze([
  'PAN_CARD',
  'AADHAAR_FRONT',
  'AADHAAR_BACK',
  'ADDRESS_PROOF'
]);

const KYC_DOC_TYPE_SET = new Set(KYC_DOC_TYPES);

export function normalizeRetentionPolicy(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const parsedDays = Number(src.retentionDays);
  const retentionDays =
    Number.isFinite(parsedDays) && parsedDays >= 1 && parsedDays <= 3650
      ? Math.floor(parsedDays)
      : DEFAULT_RETENTION_DAYS;

  const kycRetentionApproved = src.kycRetentionApproved === true;
  const excludeKyc = kycRetentionApproved ? src.excludeKyc !== false : true;

  const rawCategories = Array.isArray(src.eligibleCategories)
    ? src.eligibleCategories.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
    : [...ELIGIBLE_PHOTO_DOC_TYPES];

  const allowedSet = new Set(ELIGIBLE_PHOTO_DOC_TYPES);
  if (!excludeKyc && kycRetentionApproved) {
    for (const k of KYC_DOC_TYPES) allowedSet.add(k);
  }
  const eligibleCategories = Array.from(new Set(rawCategories.filter((c) => allowedSet.has(c))));

  return {
    enabled: src.enabled === true,
    retentionDays,
    eligibleCategories:
      eligibleCategories.length > 0 ? eligibleCategories : [...ELIGIBLE_PHOTO_DOC_TYPES],
    excludeKyc,
    kycRetentionApproved,
    legalHoldOverrideAllowed: src.legalHoldOverrideAllowed === true,
    storageProvider: String(src.storageProvider || 'S3_COMPATIBLE').trim()
  };
}

export function resolveTimestampMs(ts) {
  if (!ts) return null;
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof ts.toDate === 'function') {
    const d = ts.toDate();
    return d && !Number.isNaN(d.getTime()) ? d.getTime() : null;
  }
  if (typeof ts.seconds === 'number') {
    return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  }
  if (typeof ts._seconds === 'number') {
    return ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1e6);
  }
  const parsed = new Date(ts);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

export function normalizeObjectKey(rawKey) {
  return String(rawKey || '')
    .trim()
    .replace(/^\/+/, '');
}

/**
 * Enforces strict key ownership: key must belong solely to leads/{leadId}/...
 * Rejects traversal (".."), empty keys, and employee profile keys ("users/...").
 */
export function isObjectKeyStrictlyOwnedByLead(rawKey, leadId) {
  const key = normalizeObjectKey(rawKey);
  const cleanLeadId = String(leadId || '').trim();
  if (!key || !cleanLeadId || cleanLeadId.includes('/') || key.includes('..')) {
    return false;
  }
  if (key.startsWith('users/') || key.includes('/users/')) {
    return false;
  }
  return key.startsWith(`leads/${cleanLeadId}/`);
}

export function isKycDocType(docType) {
  return KYC_DOC_TYPE_SET.has(String(docType || '').trim().toUpperCase());
}

export function evaluateLeadRetentionEligibility(lead, policy, nowMs = Date.now(), expectedOperationId = null) {
  if (!lead || typeof lead !== 'object') {
    return { eligible: false, reason: 'LEAD_MISSING' };
  }
  const status = String(lead.status || '').trim().toUpperCase();
  if (status !== 'REJECTED') {
    return { eligible: false, reason: `STATUS_NOT_REJECTED:${status || 'UNKNOWN'}` };
  }
  if (lead.mediaRetentionStatus !== 'PENDING_DELETION') {
    return { eligible: false, reason: `RETENTION_STATUS_${lead.mediaRetentionStatus || 'NONE'}` };
  }
  if (!lead.operationId) {
    return { eligible: false, reason: 'MISSING_OPERATION_ID' };
  }
  if (expectedOperationId && lead.operationId !== expectedOperationId) {
    return { eligible: false, reason: 'OPERATION_ID_MISMATCH' };
  }
  if (lead.appealActive === true) {
    return { eligible: false, reason: 'APPEAL_ACTIVE' };
  }
  if (lead.legalHold === true && policy?.legalHoldOverrideAllowed !== true) {
    return { eligible: false, reason: 'LEGAL_HOLD_ACTIVE' };
  }
  const deleteAfterMs = resolveTimestampMs(lead.mediaDeleteAfter);
  if (deleteAfterMs === null) {
    return { eligible: false, reason: 'MISSING_MEDIA_DELETE_AFTER' };
  }
  if (deleteAfterMs > nowMs) {
    return { eligible: false, reason: 'RETENTION_WINDOW_NOT_ELAPSED', deleteAfterMs };
  }
  return { eligible: true, reason: 'ELIGIBLE', deleteAfterMs };
}

export function evaluateDocumentDeletionEligibility(docData, leadId, policy) {
  if (!docData || typeof docData !== 'object') {
    return { eligible: false, reason: 'DOCUMENT_MISSING' };
  }
  if (String(docData.mediaStatus || 'ACTIVE').toUpperCase() === 'DELETED') {
    return { eligible: false, reason: 'ALREADY_DELETED' };
  }
  if (docData.legalHold === true && policy?.legalHoldOverrideAllowed !== true) {
    return { eligible: false, reason: 'DOCUMENT_LEGAL_HOLD' };
  }
  const docType = String(docData.docType || docData.mediaCategory || '').trim().toUpperCase();
  if (!docType) {
    return { eligible: false, reason: 'MISSING_DOC_TYPE' };
  }
  if (isKycDocType(docType)) {
    const kycAllowed = policy?.excludeKyc === false && policy?.kycRetentionApproved === true;
    if (!kycAllowed) {
      return { eligible: false, reason: 'KYC_EXCLUDED_BY_POLICY' };
    }
  }
  const eligibleCats = new Set(
    (policy?.eligibleCategories || ELIGIBLE_PHOTO_DOC_TYPES).map((c) => String(c).toUpperCase())
  );
  if (!eligibleCats.has(docType)) {
    return { eligible: false, reason: `CATEGORY_NOT_ELIGIBLE:${docType}` };
  }

  const objectKey = normalizeObjectKey(docData.objectKey || docData.storagePath);
  if (!isObjectKeyStrictlyOwnedByLead(objectKey, leadId)) {
    return { eligible: false, reason: `OBJECT_KEY_OWNERSHIP_REJECTED:${objectKey || 'empty'}` };
  }

  return { eligible: true, reason: 'ELIGIBLE', objectKey, docType };
}
