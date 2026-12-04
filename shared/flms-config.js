/*
 * File: flms-config.js
 * Application: FLMS Shared Web Core (Staff Web App & Admin Control Panel)
 * Module: Centralized Configuration, 4-Status Lead Model, Legacy Mapper & Helpers
 * Purpose: Centralizes Firebase coordinates, session timeout constants, 4-status lead pipeline,
 *          legacy lead status non-destructive mapping, master option categories, field registry,
 *          masking helpers, Login ID normalization, and password validation.
 * Responsible Component: FLMS Platform Engineering
 * Firebase Project: gen-lang-client-0724026716
 * Firestore Database: ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270
 * Maintenance: Keep constants aligned with Android FlmsModels.kt and firestore.rules.
 */

export const FLMS_AUTH_EMAIL_DOMAIN = "auth.flms.internal";

export const FLMS_CONFIG = {
  appName: "FLMS Enterprise",
  firebaseConfig: {
    apiKey: "AIzaSyA53tf3fw9QWhHvEiS5BKF6NBjEVHMsiEU",
    authDomain: "gen-lang-client-0724026716.firebaseapp.com",
    projectId: "gen-lang-client-0724026716",
    storageBucket: "gen-lang-client-0724026716.firebasestorage.app",
    messagingSenderId: "199823668859",
    appId: "1:199823668859:android:dda90651c15bbe0eb054de"
  },
  databaseId: "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270",
  session: {
    inactivityTimeoutMs: 5 * 60 * 1000, // 300 seconds
    warningBeforeMs: 60 * 1000,         // 60-second visible countdown at 4 minutes
    tickIntervalMs: 1000,
    channelName: "flms_session_sync_v1"
  },
  tempPasswordPolicy: {
    defaultExpiryHours: 24,
    length: 14
  },
  // Strictly 4 standardized statuses across Android, Staff Web App, Admin Panel & Firestore Rules
  pipelineStages: ["OPEN", "PENDING", "APPROVED", "REJECTED"],
  leadStatusLabels: {
    OPEN: "Open Lead",
    PENDING: "Pending Lead",
    APPROVED: "Approved Lead",
    REJECTED: "Rejected Lead"
  },
  legacyLeadStatusMap: {
    NEW: "OPEN",
    OPEN: "OPEN",
    CONTACTED: "PENDING",
    INTERESTED: "PENDING",
    DOCUMENTS: "PENDING",
    UNDERWRITING: "PENDING",
    PENDING: "PENDING",
    APPROVED: "APPROVED",
    DISBURSED: "APPROVED",
    REJECTED: "REJECTED"
  },
  taskStatuses: ["OPEN", "IN_PROGRESS", "COMPLETED"],
  taskStatusLabels: {
    OPEN: "Open",
    IN_PROGRESS: "In Progress",
    COMPLETED: "Completed"
  },
  taskPriorities: ["LOW", "MEDIUM", "HIGH", "URGENT"],
  taskTypes: ["CALL", "VISIT", "DOCS", "KYC", "SYNC", "GENERAL"],
  portalEligibleRoles: ["BM", "CPA", "COO", "CEO", "ADMIN"],
  globalScopeRoles: ["COO", "CEO", "ADMIN"],
  masterOptionCategories: [
    { key: "DEPARTMENT", label: "Departments", description: "Corporate departments assigned to employee profiles." },
    { key: "DESIGNATION", label: "Employee Designations", description: "Corporate job titles assignable to employees." },
    { key: "LOAN_CATEGORY", label: "Loan Categories", description: "Top-level lending categories shown in product and lead forms." },
    { key: "LOAN_PURPOSE", label: "Loan Purposes", description: "Primary business and asset financing purposes." },
    { key: "LOAN_SUB_PURPOSE", label: "Loan Sub-Purposes", description: "Detailed sub-purposes linked to loan categories." },
    { key: "BUSINESS_TYPE", label: "Business / Segment Types", description: "Applicant business location or industry segments." },
    { key: "ENTITY_TYPE", label: "Legal Entity Types", description: "Proprietorship, Partnership, LLP, Private Limited, Individual." },
    { key: "PREMISES_TYPE", label: "Premises Types", description: "Owned, Rented, Leased business/residential premises options." },
    { key: "DOCUMENT_TYPE", label: "KYC Document Types", description: "Verification documents supported across KYC workflows." },
    { key: "REJECTION_REASON", label: "Rejection Reasons", description: "Standardized compliance remarks for lead and KYC rejection." },
    { key: "NOTIFICATION_OPTION", label: "Notification Rules", description: "Alert types and reminder rules across Web and Android." }
  ]
};

/** Centralized registry of configurable UI pages/sections/fields governed by Admin A-to-Z config. */
export const UI_FIELD_CATALOG = [
  { key: "lead.customerName", page: "Lead Form", label: "Customer / Entity Name", defaultVisible: true, defaultRequired: true, defaultEditable: true },
  { key: "lead.mobile", page: "Lead Form", label: "Mobile Number", defaultVisible: true, defaultRequired: true, defaultEditable: true },
  { key: "lead.panNumber", page: "Lead Form", label: "PAN Number", defaultVisible: true, defaultRequired: false, defaultEditable: true },
  { key: "lead.dsaId", page: "Lead Form", label: "DSA Partner Selection", defaultVisible: true, defaultRequired: false, defaultEditable: true },
  { key: "lead.incorporationDate", page: "Lead Form", label: "Incorporation Date", defaultVisible: true, defaultRequired: false, defaultEditable: true },
  { key: "lead.geography", page: "Lead Form", label: "Country / State / District / Area / PIN", defaultVisible: true, defaultRequired: true, defaultEditable: true },
  { key: "lead.loanAmount", page: "Lead Form", label: "Requested Loan Amount", defaultVisible: true, defaultRequired: true, defaultEditable: true },
  { key: "lead.sanctionedDisbursed", page: "Lead Detail", label: "Sanctioned & Disbursed Amount Fields", defaultVisible: true, defaultRequired: false, defaultEditable: true },
  { key: "kyc.panUnmaskSection", page: "KYC Desk", label: "PAN Reveal / Unmask Section", defaultVisible: true, defaultRequired: false, defaultEditable: false },
  { key: "tasks.assignSection", page: "Tasks", label: "Task Assignment & Reassignment Controls", defaultVisible: true, defaultRequired: false, defaultEditable: true }
];

/** Normalizes any legacy or current status string into one of the 4 standardized lead statuses. */
export function normalizeLeadStatus(rawStatus) {
  const code = String(rawStatus || "OPEN").trim().toUpperCase();
  return FLMS_CONFIG.legacyLeadStatusMap[code] || "OPEN";
}

/** Returns user-friendly display label for a normalized lead status. */
export function formatLeadStatusLabel(rawStatus) {
  const norm = normalizeLeadStatus(rawStatus);
  return FLMS_CONFIG.leadStatusLabels[norm] || "Open Lead";
}

/** Non-destructive migration analyzer: inspects leads in memory without modifying production records. */
export function buildLeadMigrationPreview(leads = []) {
  const countsByNormalized = { OPEN: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 };
  const legacyItems = [];
  for (const l of leads) {
    const raw = String(l.status || "OPEN").trim().toUpperCase();
    const mapped = FLMS_CONFIG.legacyLeadStatusMap[raw] || "OPEN";
    countsByNormalized[mapped] = (countsByNormalized[mapped] || 0) + 1;
    if (!FLMS_CONFIG.pipelineStages.includes(raw)) {
      legacyItems.push({
        id: l.id,
        leadNumber: l.leadNumber || l.id,
        customerName: l.customerName || "",
        rawStatus: raw,
        mappedStatus: mapped,
        preservesDisbursedAmount: Number(l.disbursedAmount || 0) > 0 || raw === "DISBURSED"
      });
    }
  }
  return {
    totalLeads: leads.length,
    alreadyStandardized: leads.length - legacyItems.length,
    pendingMappingCount: legacyItems.length,
    countsByNormalized,
    legacyItems
  };
}

/** Escapes untrusted text before interpolating into HTML templates. */
export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Formats numeric currency cleanly in Indian Rupee notation. */
export const fmtInr = (v) => "₹" + Number(v || 0).toLocaleString("en-IN");

/** Formats Firestore Timestamp / epoch / Date cleanly for tables and audit logs. */
export const fmtTs = (ts) => {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};

/** Masks PAN numbers in UI tables (ABCDE••••F) in accordance with KYC privacy rules. */
export const maskPan = (pan) => {
  if (!pan || String(pan).length < 10) return pan ? esc(pan) : "Not provided";
  const p = String(pan);
  return esc(p.slice(0, 5) + "••••" + p.slice(9));
};

/** Masks mobile numbers for standard list views while keeping last 2 digits identifiable. */
export const maskMobile = (m) => {
  if (!m || String(m).length < 10) return m ? esc(m) : "";
  const s = String(m);
  return esc(s.slice(0, 2) + "••••••" + s.slice(8));
};

/** Deterministic invite document ID derived from normalized corporate email. */
export function normalizeInviteId(email) {
  return ("inv_" + String(email || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "_")).slice(0, 120);
}

/** Normalizes an FLMS employee Login ID into a safe, lowercase identifier. */
export function normalizeLoginId(loginId) {
  return String(loginId || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
}

/** Maps a Login ID deterministically to its internal Firebase Auth synthetic identifier (no public Firestore lookup needed). */
export function loginIdToSyntheticEmail(loginId) {
  const norm = normalizeLoginId(loginId);
  return norm ? `${norm}@${FLMS_AUTH_EMAIL_DOMAIN}` : "";
}

/** Returns detailed password requirement flags for live UI validation checklists (8+ chars, upper, lower, digit, special). */
export function evaluatePasswordRequirements(password) {
  const p = String(password || "");
  return {
    minLength: p.length >= 8,
    hasUppercase: /[A-Z]/.test(p),
    hasLowercase: /[a-z]/.test(p),
    hasDigit: /[0-9]/.test(p),
    hasSpecial: /[^A-Za-z0-9]/.test(p)
  };
}

/** Validates corporate password policy before submitting to Firebase Auth. */
export function validatePasswordStrength(password) {
  const r = evaluatePasswordRequirements(password);
  if (!r.minLength) return "Password must be at least 8 characters long.";
  if (!r.hasUppercase) return "Password must include at least one uppercase letter.";
  if (!r.hasLowercase) return "Password must include at least one lowercase letter.";
  if (!r.hasDigit) return "Password must include at least one digit.";
  if (!r.hasSpecial) return "Password must include at least one special character.";
  return null;
}

/** Builds a sanitized, secret-free AuditLog record payload matching firestore.rules (/AuditLog/{logId}). */
export function buildAuditLogPayload({
  userId,
  actionDescription,
  actorName = "",
  portal = "WEB",
  category = "SYSTEM",
  action = "",
  targetType = "",
  targetId = ""
}) {
  const uid = String(userId || "").trim();
  if (!uid) throw new Error("AuditLog requires userId.");
  const rawDesc = String(actionDescription || "").trim();
  const safeDesc = rawDesc.length >= 3 ? rawDesc.slice(0, 500) : "System action recorded";
  const payload = {
    userId: uid.slice(0, 128),
    actionDescription: safeDesc,
    portal: String(portal || "WEB").slice(0, 32),
    category: String(category || "SYSTEM").slice(0, 40)
  };
  if (actorName) payload.actorName = String(actorName).trim().slice(0, 120);
  if (action) payload.action = String(action).trim().slice(0, 80);
  if (targetType) payload.targetType = String(targetType).trim().slice(0, 64);
  if (targetId) payload.targetId = String(targetId).trim().slice(0, 128);
  return payload;
}

export const FLMS_BRIDGE_CONFIG = {
  defaultPort: 4179,
  host: "127.0.0.1",
  requestTimeoutMs: 25000,
  healthTimeoutMs: 3500
};

export function getLocalAdminBridgeUrl(port = FLMS_BRIDGE_CONFIG.defaultPort) {
  const numeric = Number(port) || FLMS_BRIDGE_CONFIG.defaultPort;
  const safePort = numeric >= 1024 && numeric <= 65535 ? numeric : FLMS_BRIDGE_CONFIG.defaultPort;
  return `http://${FLMS_BRIDGE_CONFIG.host}:${safePort}`;
}

export function slugifyMasterId(prefix, rawValue, maxLen = 72) {
  const slug = String(rawValue || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const cleanPrefix = String(prefix || "").trim().replace(/[^a-z0-9_]/gi, "").toLowerCase();
  const combined = cleanPrefix ? `${cleanPrefix}_${slug || "item"}` : slug || "item";
  return combined.slice(0, maxLen);
}

/** Generates a safe client correlation ID without leaking internal secrets or tokens. */
export function buildDiagnosticRef() {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const time = (Date.now() % 100000).toString().padStart(5, "0");
  return `FLMS-${time}-${rand}`;
}

/** Formats Firestore and Auth errors into clear, plain-language guidance without raw SDK JSON dumps. */
export function formatFirebaseError(err, fallback = "Operation failed. Please try again.") {
  const code = String(err?.code || "").trim().toLowerCase();
  const rawMsg = String(err?.message || "").trim();
  const lowerMsg = rawMsg.toLowerCase();

  if (code === "permission-denied" || lowerMsg.includes("missing or insufficient permissions")) {
    return "You do not have permission for this action, or required fields did not pass validation.";
  }
  if (code === "unauthenticated" || code === "auth/user-token-expired" || lowerMsg.includes("unauthenticated")) {
    return "Your session expired. Sign in again to continue.";
  }
  if (code === "unavailable" || code === "auth/network-request-failed" || lowerMsg.includes("network-request-failed") || lowerMsg.includes("failed to fetch") || lowerMsg.includes("offline")) {
    return "Network connection unavailable. Check your internet access and try again.";
  }
  if (code === "deadline-exceeded" || lowerMsg.includes("timeout") || lowerMsg.includes("timed out")) {
    return "The request took too long to complete. Verify connection stability and retry.";
  }
  if (code === "already-exists" || code === "auth/email-already-in-use") {
    return "A record or Login ID with this identifier already exists.";
  }
  if (code === "not-found") {
    return "The requested record was not found or may have been removed.";
  }
  if (code === "failed-precondition") {
    return "This action cannot be completed right now because a prerequisite state or index is missing.";
  }
  if (code === "resource-exhausted") {
    return "Service quota or rate limit temporarily reached. Wait a moment before retrying.";
  }
  if (code === "invalid-argument") {
    return "One or more entered values are invalid. Review the highlighted fields and try again.";
  }
  if (code === "cancelled" || code === "aborted") {
    return "The operation was interrupted before completion. Please try again.";
  }
  if (code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/user-not-found" || code === "auth/invalid-email") {
    return "Invalid Login ID or password. Check your credentials and try again.";
  }
  if (code === "auth/user-disabled") {
    return "This account has been disabled. Contact your Administrator for assistance.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many sign-in attempts. Wait a few minutes before trying again or contact your Administrator.";
  }
  if (code === "auth/requires-recent-login") {
    return "For security, sign in again with your current password before updating credentials.";
  }
  if (code === "auth/weak-password") {
    return "Password does not meet security requirements (minimum 8 characters with uppercase, lowercase, digit, and special character).";
  }
  if (code === "auth/operation-not-allowed") {
    return "Password sign-in is currently disabled for this workspace. Contact your Administrator.";
  }

  // Avoid bubbling raw Firebase internal strings or JSON payloads directly to users
  if (!rawMsg || rawMsg.startsWith("FirebaseError:") || rawMsg.startsWith("{") || lowerMsg.includes("projects/")) {
    return fallback;
  }
  return rawMsg.length > 220 ? `${rawMsg.slice(0, 217)}...` : rawMsg;
}

/** Maps Local Admin Bridge HTTP/network errors into clear Admin action guidance. */
export function formatBridgeError(err, fallback = "Unable to complete provisioning request.") {
  const code = String(err?.code || "").trim().toUpperCase();
  const msg = String(err?.message || "").trim();
  const lower = msg.toLowerCase();

  if (code === "BRIDGE_UNREACHABLE" || lower.includes("failed to fetch") || lower.includes("econnrefused") || lower.includes("networkerror")) {
    return "Admin Desktop Bridge is not reachable on this workstation. Start the Desktop Bridge service on port 4179 and click Retry Check.";
  }
  if (code === "BRIDGE_TIMEOUT" || err?.name === "AbortError") {
    return "The provisioning request timed out waiting for the Desktop Bridge. Use 'Check Operation Status' with the same Operation ID before retrying.";
  }
  if (code === "ADC_REQUIRED" || code === "ADC_MISMATCH" || lower.includes("application default credentials")) {
    return msg || "Workstation Google ADC credentials are missing or do not match your signed-in Admin account.";
  }
  if (code === "PERMISSION_DENIED" || code === "UNAUTHENTICATED") {
    return msg || "You are not authorized to provision this employee account.";
  }
  return msg || fallback;
}

export function isProductApplicable(product, role, branchId) {
  if (!product || product.active === false || product.archived) return false;
  if (product.applicableRoles && Array.isArray(product.applicableRoles) && product.applicableRoles.length > 0) {
    if (role && !product.applicableRoles.includes(role)) return false;
  }
  if (product.applicableBranches && Array.isArray(product.applicableBranches) && product.applicableBranches.length > 0) {
    if (branchId && !product.applicableBranches.includes(branchId)) return false;
  }
  return true;
}

export function validateProductLoanAmount(product, amount) {
  const amt = Number(amount || 0);
  const minAmt = Number(product?.minLoanAmount || 10000);
  const maxAmt = Number(product?.maxLoanAmount || 50000000);
  if (amt < minAmt) return `Minimum loan amount for ${product?.product || "Selected Product"} is ${fmtInr(minAmt)}.`;
  if (amt > maxAmt) return `Maximum loan amount for ${product?.product || "Selected Product"} is ${fmtInr(maxAmt)}.`;
  return null;
}

export function isDynamicFieldVisible(def, role, values = {}, platform = "WEB") {
  if (!def || def.active === false || def.archived) return false;
  if (def.platform && def.platform !== "ALL" && def.platform !== platform) return false;
  if (def.applicableRoles && Array.isArray(def.applicableRoles) && def.applicableRoles.length > 0) {
    if (role && !def.applicableRoles.includes(role)) return false;
  }
  if (def.conditionalField && def.conditionalValue !== undefined) {
    const actual = values[def.conditionalField];
    if (String(actual) !== String(def.conditionalValue)) return false;
  }
  return true;
}

export function validateDynamicFieldValue(def, rawValue) {
  const val = String(rawValue ?? "").trim();
  if (def.required && !val) return `${def.label || def.key} is required.`;
  if (def.fieldType === "NUMBER" && val !== "") {
    const num = Number(val);
    if (Number.isNaN(num)) return `${def.label} must be a valid number.`;
    if (def.min !== undefined && num < Number(def.min)) return `${def.label} cannot be less than ${def.min}.`;
    if (def.max !== undefined && num > Number(def.max)) return `${def.label} cannot exceed ${def.max}.`;
  }
  if (def.fieldType === "TEXT" && val !== "") {
    if (def.minLength !== undefined && val.length < Number(def.minLength)) return `${def.label} must be at least ${def.minLength} characters.`;
    if (def.maxLength !== undefined && val.length > Number(def.maxLength)) return `${def.label} cannot exceed ${def.maxLength} characters.`;
    if (def.regexPattern) {
      try {
        const re = new RegExp(def.regexPattern);
        if (!re.test(val)) return `${def.label} format is invalid.`;
      } catch (_) {}
    }
  }
  return null;
}


