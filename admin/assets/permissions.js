/*
 * File: permissions.js
 * Application: FLMS Admin Control Panel
 * Module: Centralized RBAC Catalog, Precedence Evaluator & Audit Logger
 * Purpose: Defines the single source of truth for FLMS roles, permission catalog keys,
 *          granular actions (including assign/reassign), evaluation precedence
 *          (Kill-Switch > Admin > Employee Override > Branch Override > Role > Default),
 *          and append-only audit log writing to Firestore.
 * Security Note: UI checks mirror firestore.rules; rules always remain authoritative server-side.
 */

import {
  doc,
  getDoc,
  setDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { normalizeInviteId as sharedNormalizeInviteId, UI_FIELD_CATALOG } from "../../shared/flms-config.js";
import { recordAuditLog } from "../../shared/flms-audit.js";

export const ALL_ACTIONS = [
  "view",
  "create",
  "edit",
  "delete",
  "approve",
  "reject",
  "assign",
  "reassign",
  "export"
];

export const DEFAULT_ROLES = [
  {
    roleCode: "RM",
    displayName: "Relationship Manager",
    description: "Field officer capturing leads, site visits, KYC documents, and assigned follow-up tasks.",
    rank: 10,
    defaultScope: "OWN",
    systemProtected: true
  },
  {
    roleCode: "LO",
    displayName: "Loan Officer",
    description: "Field origination officer managing loan files, follow-ups, and KYC collection.",
    rank: 20,
    defaultScope: "OWN",
    systemProtected: true
  },
  {
    roleCode: "CPA",
    displayName: "Credit & Processing Analyst",
    description: "Branch credit officer reviewing KYC, underwriting files, and sanction checks.",
    rank: 40,
    defaultScope: "BRANCH",
    systemProtected: true
  },
  {
    roleCode: "BM",
    displayName: "Branch Manager",
    description: "Manages branch team performance, lead assignment, KYC review, and site visits.",
    rank: 60,
    defaultScope: "BRANCH",
    systemProtected: true
  },
  {
    roleCode: "COO",
    displayName: "Chief Operating Officer",
    description: "Global operations executive with multi-branch visibility, audit logs, and MIS reports.",
    rank: 80,
    defaultScope: "GLOBAL",
    systemProtected: true
  },
  {
    roleCode: "CEO",
    displayName: "Chief Executive Officer",
    description: "Executive leadership with organization-wide visibility across branches, leads, and audits.",
    rank: 90,
    defaultScope: "GLOBAL",
    systemProtected: true
  },
  {
    roleCode: "ADMIN",
    displayName: "System Administrator",
    description: "Full system control over employees, roles, centralized permissions, branches, and security.",
    rank: 100,
    defaultScope: "GLOBAL",
    systemProtected: true
  }
];

export const PERMISSION_CATALOG = [
  {
    permKey: "dashboard.view",
    module: "Dashboard",
    featureName: "Executive & Staff Dashboard",
    description: "Access KPI cards, pipeline totals, and performance summaries.",
    supportedActions: ["view", "export"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.view",
    module: "Leads",
    featureName: "View Leads Pipeline",
    description: "View assigned leads (OWN), branch leads (BRANCH), or organization-wide leads (GLOBAL).",
    supportedActions: ["view", "export"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.create",
    module: "Leads",
    featureName: "Create New Lead",
    description: "Capture and submit new field loan applications across Web and Android.",
    supportedActions: ["create"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.edit",
    module: "Leads",
    featureName: "Update Lead & Follow-ups",
    description: "Update lead stages, remarks, follow-ups, and disbursement figures.",
    supportedActions: ["edit", "approve", "reject"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.reassign",
    module: "Leads",
    featureName: "Assign & Reassign Lead Owner",
    description: "Assign or reassign single/bulk leads between officers and branches.",
    supportedActions: ["edit", "assign", "reassign", "approve"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "leads.delete",
    module: "Leads",
    featureName: "Delete Lead Records",
    description: "Permanently remove test or duplicate lead records (Admin restricted).",
    supportedActions: ["delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "kyc.upload",
    module: "KYC",
    featureName: "Capture & Upload KYC Docs",
    description: "Upload PAN, Aadhaar, Address Proof, and live geo-tagged photos.",
    supportedActions: ["create", "edit"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "kyc.review",
    module: "KYC",
    featureName: "Verify or Reject KYC Docs",
    description: "Review uploaded KYC documents and approve or reject with mandatory reason.",
    supportedActions: ["view", "approve", "reject"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "kyc.pan_unmask",
    module: "KYC",
    featureName: "Unmask Full PAN Number",
    description: "Reveal unmasked PAN numbers (every reveal is logged to audit history).",
    supportedActions: ["view"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "tasks.view",
    module: "Tasks",
    featureName: "View Follow-Up & Operational Tasks",
    description: "View assigned tasks, priority badges, due dates, and overdue indicators.",
    supportedActions: ["view"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "tasks.create",
    module: "Tasks",
    featureName: "Create Self Tasks",
    description: "Create new follow-up, call, visit, or document collection tasks.",
    supportedActions: ["create"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "tasks.edit",
    module: "Tasks",
    featureName: "Edit Task Status & Progress",
    description: "Update task progress (OPEN, IN_PROGRESS, COMPLETED), notes, and due dates.",
    supportedActions: ["edit"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "tasks.assign",
    module: "Tasks",
    featureName: "Assign & Reassign Tasks",
    description: "Delegate or reassign operational tasks across branch officers and teams.",
    supportedActions: ["create", "assign", "reassign"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "tasks.manage",
    module: "Tasks",
    featureName: "Task Administration & Oversight",
    description: "Edit, prioritize, reassign, or manage tasks across branch or organization.",
    supportedActions: ["view", "create", "edit", "assign", "reassign", "delete"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "calculators.use",
    module: "Tools",
    featureName: "EMI, FOIR & Eligibility Calculators",
    description: "Use financial calculators and attach calculation quotes to leads.",
    supportedActions: ["view", "create"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "reports.view",
    module: "Reports",
    featureName: "Analytics & MIS Reports",
    description: "View employee, branch, product, conversion, task, and disbursement reports.",
    supportedActions: ["view"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "reports.export",
    module: "Reports",
    featureName: "Export CSV / MIS Downloads",
    description: "Download CSV MIS exports from Leads, KYC, Tasks, and Reports.",
    supportedActions: ["export"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "products.manage",
    module: "Products",
    featureName: "Manage Loan Products Catalog",
    description: "Create, edit, enable/disable, archive, and safely delete loan products.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "branches.manage",
    module: "Organization",
    featureName: "Manage Branches & Areas",
    description: "Create/update branches, pin codes, service areas, transfers, and managers.",
    supportedActions: ["view", "create", "edit", "assign", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "dsa.manage",
    module: "Organization",
    featureName: "Manage DSA Channel Partners",
    description: "Onboard, edit, filter, enable/disable, archive, and safely delete DSA partners.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "geo.manage",
    module: "Geography",
    featureName: "Manage Geographic Hierarchy",
    description: "Manage countries, states, districts, branches, localities, and PIN mappings.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "employees.manage",
    module: "Employees",
    featureName: "Manage Employees & Login Provisioning",
    description: "Provision employee Login IDs, rotating temp passwords, targets, and account status.",
    supportedActions: ["view", "create", "edit", "assign", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "permissions.manage",
    module: "Security",
    featureName: "Centralized Permission & Field Control",
    description: "Configure role matrices, employee/branch overrides, page/field visibility, and kill-switches.",
    supportedActions: ["view", "create", "edit", "delete", "approve"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "admins.manage",
    module: "Security",
    featureName: "Admin Privilege Governance",
    description: "Grant or revoke delegated Admin panel privileges while protecting Primary Owner lock.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "audit.view",
    module: "Security",
    featureName: "Audit & Security Center",
    description: "Inspect immutable admin activity logs, password reset queue, and auth events.",
    supportedActions: ["view", "export"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "settings.manage",
    module: "Settings",
    featureName: "System, Master Options & DSA Settings",
    description: "Configure system policies, master dropdown options, SLA thresholds, and DSA partners.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  }
];

function makePermEntry(effect, actionsList, scope) {
  const actions = {};
  for (const act of ALL_ACTIONS) {
    actions[act] = actionsList.includes(act);
  }
  return { effect, actions, scope };
}

/** Builds clean default RBAC matrix for a role when Firestore doc is not yet customized. */
export function buildDefaultRolePermissions(roleCode) {
  const map = {};
  for (const item of PERMISSION_CATALOG) {
    map[item.permKey] = makePermEntry("DENY", [], "OWN");
  }

  if (roleCode === "RM" || roleCode === "LO") {
    map["dashboard.view"] = makePermEntry("ALLOW", ["view"], "OWN");
    map["leads.view"] = makePermEntry("ALLOW", ["view"], "OWN");
    map["leads.create"] = makePermEntry("ALLOW", ["create"], "OWN");
    map["leads.edit"] = makePermEntry("ALLOW", ["edit"], "OWN");
    map["kyc.upload"] = makePermEntry("ALLOW", ["create", "edit"], "OWN");
    map["tasks.view"] = makePermEntry("ALLOW", ["view"], "OWN");
    map["tasks.create"] = makePermEntry("ALLOW", ["create"], "OWN");
    map["tasks.edit"] = makePermEntry("ALLOW", ["edit"], "OWN");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "OWN");
  } else if (roleCode === "CPA") {
    map["dashboard.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["leads.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["leads.edit"] = makePermEntry("ALLOW", ["edit", "approve", "reject"], "BRANCH");
    map["kyc.review"] = makePermEntry("ALLOW", ["view", "approve", "reject"], "BRANCH");
    map["kyc.pan_unmask"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["tasks.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["tasks.create"] = makePermEntry("ALLOW", ["create"], "BRANCH");
    map["tasks.edit"] = makePermEntry("ALLOW", ["edit"], "BRANCH");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "BRANCH");
    map["reports.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
  } else if (roleCode === "BM") {
    map["dashboard.view"] = makePermEntry("ALLOW", ["view", "export"], "BRANCH");
    map["leads.view"] = makePermEntry("ALLOW", ["view", "export"], "BRANCH");
    map["leads.create"] = makePermEntry("ALLOW", ["create"], "BRANCH");
    map["leads.edit"] = makePermEntry("ALLOW", ["edit", "approve", "reject"], "BRANCH");
    map["leads.reassign"] = makePermEntry("ALLOW", ["edit", "assign", "reassign", "approve"], "BRANCH");
    map["kyc.upload"] = makePermEntry("ALLOW", ["create", "edit"], "BRANCH");
    map["kyc.review"] = makePermEntry("ALLOW", ["view", "approve", "reject"], "BRANCH");
    map["kyc.pan_unmask"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["tasks.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["tasks.create"] = makePermEntry("ALLOW", ["create"], "BRANCH");
    map["tasks.edit"] = makePermEntry("ALLOW", ["edit"], "BRANCH");
    map["tasks.assign"] = makePermEntry("ALLOW", ["create", "assign", "reassign"], "BRANCH");
    map["tasks.manage"] = makePermEntry("ALLOW", ["view", "create", "edit", "assign", "reassign"], "BRANCH");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "BRANCH");
    map["reports.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["reports.export"] = makePermEntry("ALLOW", ["export"], "BRANCH");
    map["dsa.manage"] = makePermEntry("ALLOW", ["view"], "BRANCH");
  } else if (roleCode === "COO" || roleCode === "CEO") {
    for (const item of PERMISSION_CATALOG) {
      if (!["permissions.manage", "admins.manage", "leads.delete", "settings.manage"].includes(item.permKey)) {
        map[item.permKey] = makePermEntry("ALLOW", item.supportedActions, "GLOBAL");
      }
    }
    map["employees.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["branches.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["dsa.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["geo.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["products.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["settings.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
  } else if (roleCode === "ADMIN") {
    for (const item of PERMISSION_CATALOG) {
      map[item.permKey] = makePermEntry("ALLOW", item.supportedActions, "GLOBAL");
    }
  }
  return map;
}

/**
 * Evaluates effective permission using strict enterprise precedence:
 * 1. Global Feature Kill-Switch
 * 2. Admin override safety lock
 * 3. Individual Employee Override (/user_permissions/{uid})
 * 4. Branch Override (/branch_permissions/{branchId})
 * 5. Role Permission Matrix (/role_permissions/{role})
 * 6. Built-in fallback matrix
 */
export function evaluatePermission({
  roleCode,
  isAdminFlag,
  catalogMap,
  rolePermsMap,
  branchOverridesMap,
  userOverridesMap,
  permKey,
  action = "view"
}) {
  const cat = catalogMap?.[permKey];
  if (cat && cat.featureEnabled === false && permKey !== "permissions.manage") {
    return { allowed: false, scope: "OWN", source: "FEATURE_DISABLED" };
  }
  if (isAdminFlag || roleCode === "ADMIN") {
    return { allowed: true, scope: "GLOBAL", source: "ADMIN" };
  }
  const userEntry = userOverridesMap?.[permKey];
  if (userEntry) {
    const actionAllowed = userEntry.effect === "ALLOW" && (!userEntry.actions || userEntry.actions[action] !== false);
    return {
      allowed: actionAllowed,
      scope: userEntry.scope || cat?.defaultScope || "OWN",
      source: "USER_OVERRIDE"
    };
  }
  const branchEntry = branchOverridesMap?.[permKey];
  if (branchEntry) {
    const actionAllowed = branchEntry.effect === "ALLOW" && (!branchEntry.actions || branchEntry.actions[action] !== false);
    return {
      allowed: actionAllowed,
      scope: branchEntry.scope || cat?.defaultScope || "BRANCH",
      source: "BRANCH_OVERRIDE"
    };
  }
  const roleEntry = rolePermsMap?.[permKey];
  if (roleEntry) {
    const actionAllowed = roleEntry.effect === "ALLOW" && (!roleEntry.actions || roleEntry.actions[action] !== false);
    return {
      allowed: actionAllowed,
      scope: roleEntry.scope || cat?.defaultScope || "OWN",
      source: "ROLE_DEFAULT"
    };
  }
  const fallback = buildDefaultRolePermissions(roleCode || "RM")[permKey];
  if (fallback) {
    return {
      allowed: fallback.effect === "ALLOW" && (!fallback.actions || fallback.actions[action] !== false),
      scope: fallback.scope || "OWN",
      source: "SYSTEM_DEFAULT"
    };
  }
  return { allowed: false, scope: "OWN", source: "DENY_DEFAULT" };
}

/** Seeds baseline roles, permission catalog, and system settings idempotently when Admin enters. */
export async function ensureDefaultPermissionsSeeded(db, actorName, actorUid) {
  for (const roleDef of DEFAULT_ROLES) {
    const rRef = doc(db, "roles", roleDef.roleCode);
    const rSnap = await getDoc(rRef).catch(() => null);
    if (!rSnap || !rSnap.exists()) {
      await setDoc(rRef, { ...roleDef, updatedAt: serverTimestamp(), updatedBy: actorName || actorUid }).catch(() => {});
    }
    const rpRef = doc(db, "role_permissions", roleDef.roleCode);
    const rpSnap = await getDoc(rpRef).catch(() => null);
    if (!rpSnap || !rpSnap.exists()) {
      await setDoc(rpRef, {
        roleCode: roleDef.roleCode,
        permissions: buildDefaultRolePermissions(roleDef.roleCode),
        updatedAt: serverTimestamp(),
        updatedBy: actorName || actorUid
      }).catch(() => {});
    }
  }

  for (const item of PERMISSION_CATALOG) {
    const cRef = doc(db, "permission_catalog", item.permKey);
    const cSnap = await getDoc(cRef).catch(() => null);
    if (!cSnap || !cSnap.exists()) {
      await setDoc(cRef, { ...item, updatedAt: serverTimestamp(), updatedBy: actorName || actorUid }).catch(() => {});
    }
  }

  const sysRef = doc(db, "system_settings", "global");
  const sysSnap = await getDoc(sysRef).catch(() => null);
  if (!sysSnap || !sysSnap.exists()) {
    await setDoc(sysRef, {
      companyName: "FLMS Enterprise Lending",
      defaultMonthlyLeadTarget: 20,
      defaultMonthlyVolumeTarget: 5000000,
      pipelineStages: ["OPEN", "PENDING", "APPROVED", "REJECTED"],
      slaPendingDocsHours: 48,
      notificationsEnabled: true,
      panMaskingEnabled: true,
      updatedAt: serverTimestamp(),
      updatedBy: actorName || actorUid
    }).catch(() => {});
  }

  const statusRef = doc(db, "admin_access", "status");
  const statusSnap = await getDoc(statusRef).catch(() => null);
  if (!statusSnap || !statusSnap.exists()) {
    await setDoc(statusRef, {
      portalActive: true,
      updatedAt: serverTimestamp(),
      updatedBy: actorUid
    }).catch(() => {});
  }
}

/** Appends an immutable governance audit entry; throws if Firestore rejects the write. */
export async function writeAuditLog(db, {
  actorUid,
  actorName,
  targetType,
  targetId,
  action,
  previousValue = null,
  newValue = null,
  reason,
  category = "SYSTEM"
}) {
  const cleanReason = String(reason || "Administrative update").trim();
  const safeReason = cleanReason.length >= 3 ? cleanReason.slice(0, 500) : "Administrative action";
  const logRef = doc(collection(db, "admin_audit_logs"));
  await setDoc(logRef, {
    actorUid,
    actorName: String(actorName || "Admin").slice(0, 120),
    targetType: String(targetType || "SYSTEM").slice(0, 64),
    targetId: String(targetId || "global").slice(0, 128),
    action: String(action || "UPDATED").slice(0, 80),
    previousValue: previousValue || {},
    newValue: newValue || {},
    reason: safeReason,
    category: String(category || "SYSTEM").slice(0, 40),
    createdAt: serverTimestamp()
  });
  await recordAuditLog(db, {
    userId: actorUid,
    actionDescription: `[${String(category || "SYSTEM")}] ${String(action || "UPDATED")} ${String(targetType || "SYSTEM")}:${String(targetId || "global")} — ${safeReason}`,
    actorName: String(actorName || "Admin"),
    portal: "ADMIN_PANEL",
    category: String(category || "SYSTEM"),
    action: String(action || "UPDATED"),
    targetType: String(targetType || "SYSTEM"),
    targetId: String(targetId || "global")
  }).catch(() => {});
}

export { UI_FIELD_CATALOG };

/** Evaluates Page/Section/Field UI visibility, requiredness, and editability (Employee > Branch > Role > Default). */
export function evaluateFieldConfig({ roleCode, branchId, uid, fieldConfigsMap = {}, fieldKey }) {
  const cat = UI_FIELD_CATALOG.find((f) => f.key === fieldKey) || {
    key: fieldKey,
    defaultVisible: true,
    defaultRequired: false,
    defaultEditable: true
  };
  const base = {
    visible: cat.defaultVisible !== false,
    required: Boolean(cat.defaultRequired),
    editable: cat.defaultEditable !== false,
    source: "CATALOG_DEFAULT"
  };
  const roleDoc = fieldConfigsMap[`ROLE_${roleCode}`]?.fields?.[fieldKey];
  if (roleDoc) {
    Object.assign(base, {
      visible: roleDoc.visible !== false,
      required: Boolean(roleDoc.required),
      editable: roleDoc.editable !== false,
      source: `ROLE_${roleCode}`
    });
  }
  const brDoc = branchId ? fieldConfigsMap[`BRANCH_${branchId}`]?.fields?.[fieldKey] : null;
  if (brDoc) {
    Object.assign(base, {
      visible: brDoc.visible !== false,
      required: Boolean(brDoc.required),
      editable: brDoc.editable !== false,
      source: `BRANCH_${branchId}`
    });
  }
  const empDoc = uid ? fieldConfigsMap[`EMP_${uid}`]?.fields?.[fieldKey] : null;
  if (empDoc) {
    Object.assign(base, {
      visible: empDoc.visible !== false,
      required: Boolean(empDoc.required),
      editable: empDoc.editable !== false,
      source: `EMP_${uid}`
    });
  }
  return base;
}

export const normalizeInviteId = sharedNormalizeInviteId;
