/*
 * File: flms-media-retention.js
 * Application: FLMS Shared Web Core (Staff Web App & Admin Control Panel)
 * Purpose: Configurable 30-day rejected-lead media retention & reopening cancellation policy.
 *          Computes required rejection metadata (rejectedAt, mediaRetentionStatus, mediaDeleteAfter,
 *          rejectedBy, rejectionReason, operationId), enforces KYC & legal-hold exclusions by default,
 *          and cancels pending deletion when a rejected lead is reopened or appealed.
 */

export const DEFAULT_RETENTION_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const ELIGIBLE_PHOTO_DOC_TYPES = Object.freeze([
  "LIVE_PROFILE_PHOTO",
  "LIVE_BUSINESS_PHOTO"
]);

export const KYC_DOC_TYPES = Object.freeze([
  "PAN_CARD",
  "AADHAAR_FRONT",
  "AADHAAR_BACK",
  "ADDRESS_PROOF"
]);

export const DEFAULT_MEDIA_RETENTION_SETTINGS = Object.freeze({
  enabled: false,
  retentionDays: DEFAULT_RETENTION_DAYS,
  eligibleCategories: [...ELIGIBLE_PHOTO_DOC_TYPES],
  excludeKyc: true,
  kycRetentionApproved: false,
  complianceOfficerName: "",
  complianceApprovalNote: "",
  legalHoldOverrideAllowed: false,
  storageProvider: "S3_COMPATIBLE"
});

export function normalizeMediaRetentionSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const parsedDays = Number(src.retentionDays);
  const retentionDays =
    Number.isFinite(parsedDays) && parsedDays >= 1 && parsedDays <= 3650
      ? Math.floor(parsedDays)
      : DEFAULT_RETENTION_DAYS;

  const kycApproved = src.kycRetentionApproved === true;
  const excludeKyc = kycApproved ? src.excludeKyc !== false : true;

  const rawCategories = Array.isArray(src.eligibleCategories)
    ? src.eligibleCategories.map((c) => String(c || "").trim().toUpperCase()).filter(Boolean)
    : [...ELIGIBLE_PHOTO_DOC_TYPES];

  const allowedSet = new Set(ELIGIBLE_PHOTO_DOC_TYPES);
  if (!excludeKyc && kycApproved) {
    for (const k of KYC_DOC_TYPES) allowedSet.add(k);
  }
  const eligibleCategories = Array.from(new Set(rawCategories.filter((c) => allowedSet.has(c))));

  return {
    enabled: src.enabled === true,
    retentionDays,
    eligibleCategories:
      eligibleCategories.length > 0 ? eligibleCategories : [...ELIGIBLE_PHOTO_DOC_TYPES],
    excludeKyc,
    kycRetentionApproved: kycApproved,
    complianceOfficerName: String(src.complianceOfficerName || "").trim().slice(0, 120),
    complianceApprovalNote: String(src.complianceApprovalNote || "").trim().slice(0, 400),
    legalHoldOverrideAllowed: src.legalHoldOverrideAllowed === true,
    storageProvider: String(src.storageProvider || "S3_COMPATIBLE").trim().slice(0, 40)
  };
}

export function generateRetentionOperationId(nowMs = Date.now()) {
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14).padEnd(12, "0");
  return `RET-${nowMs}-${rand.toUpperCase()}`;
}

export function resolveTimestampMs(ts) {
  if (!ts) return null;
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof ts.toDate === "function") {
    const d = ts.toDate();
    return d && !Number.isNaN(d.getTime()) ? d.getTime() : null;
  }
  if (typeof ts.seconds === "number") {
    return ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1e6);
  }
  const parsed = new Date(ts);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

export function buildRejectionRetentionFields({
  reason,
  actorUid,
  actorName,
  retentionDays = DEFAULT_RETENTION_DAYS,
  nowMs = Date.now(),
  operationId = generateRetentionOperationId(nowMs)
}) {
  const safeDays =
    Number.isFinite(Number(retentionDays)) && Number(retentionDays) >= 1
      ? Math.floor(Number(retentionDays))
      : DEFAULT_RETENTION_DAYS;
  const rejectedDate = new Date(nowMs);
  const deleteAfterDate = new Date(nowMs + safeDays * DAY_MS);
  const cleanReason = String(reason || "Lead rejected").trim().slice(0, 400);
  const actorLabel = actorName ? `${String(actorName).trim()} (${actorUid || "unknown"})` : String(actorUid || "SYSTEM");

  return {
    rejectedAt: rejectedDate,
    mediaRetentionStatus: "PENDING_DELETION",
    mediaDeleteAfter: deleteAfterDate,
    rejectedBy: actorLabel.slice(0, 160),
    rejectedByUid: String(actorUid || "").slice(0, 128),
    rejectedByName: String(actorName || "").trim().slice(0, 100),
    rejectionReason: cleanReason,
    operationId
  };
}

export function buildReopenedCancellationFields({
  previousOperationId = null,
  actorUid = "",
  actorName = "",
  nowMs = Date.now()
}) {
  const actorLabel = actorName ? `${String(actorName).trim()} (${actorUid || "unknown"})` : String(actorUid || "SYSTEM");
  return {
    mediaRetentionStatus: "CANCELLED",
    operationId: null,
    cancelledOperationId: previousOperationId || null,
    mediaDeleteAfter: null,
    mediaDeletionCancelledAt: new Date(nowMs),
    mediaDeletionCancelledBy: actorLabel.slice(0, 160),
    appealActive: false
  };
}

/**
 * Computes retention metadata updates when transitioning lead status.
 * Preserves existing lead document and history while managing PENDING_DELETION / CANCELLED state.
 */
export function computeLeadMediaTransitionUpdates({
  previousLead = {},
  nextStatus,
  reason = "",
  actorUid = "",
  actorName = "",
  retentionSettings = null,
  nowMs = Date.now()
}) {
  const prevStatus = String(previousLead.status || "OPEN").trim().toUpperCase();
  const targetStatus = String(nextStatus || "OPEN").trim().toUpperCase();
  const normalized = normalizeMediaRetentionSettings(retentionSettings);

  if (targetStatus === "REJECTED") {
    const alreadyRejected = prevStatus === "REJECTED";
    const existingRejectedMs = resolveTimestampMs(previousLead.rejectedAt);
    const existingOpId = previousLead.operationId || null;
    if (alreadyRejected && existingRejectedMs && existingOpId && previousLead.mediaRetentionStatus === "PENDING_DELETION") {
      return {
        transition: "STAYED_REJECTED",
        fields: {
          rejectionReason: String(reason || previousLead.rejectionReason || "Rejected").trim().slice(0, 400)
        }
      };
    }
    return {
      transition: "REJECTED",
      fields: buildRejectionRetentionFields({
        reason: reason || "Rejected in review",
        actorUid,
        actorName,
        retentionDays: normalized.retentionDays,
        nowMs
      })
    };
  }

  if (prevStatus === "REJECTED" && targetStatus !== "REJECTED") {
    return {
      transition: "REOPENED_FROM_REJECTED",
      fields: buildReopenedCancellationFields({
        previousOperationId: previousLead.operationId || null,
        actorUid,
        actorName,
        nowMs
      })
    };
  }

  return {
    transition: "NO_RETENTION_CHANGE",
    fields: {}
  };
}
