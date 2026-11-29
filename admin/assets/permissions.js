import {
  doc,
  getDoc,
  setDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

export const ALL_ACTIONS = ["view", "create", "edit", "delete", "approve", "reject", "export"];

export const DEFAULT_ROLES = [
  {
    roleCode: "RM",
    displayName: "Relationship Manager",
    description: "Field officer capturing leads, site visits, KYC documents, and daily attendance.",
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
    description: "Manages branch team performance, lead reassignment, KYC review, and site visits.",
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
    supportedActions: ["view"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.create",
    module: "Leads",
    featureName: "Create New Lead",
    description: "Capture and submit new field loan applications across web and Android.",
    supportedActions: ["create"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.edit",
    module: "Leads",
    featureName: "Update Lead & Follow-ups",
    description: "Update lead stages, remarks, follow-ups, and disbursement figures.",
    supportedActions: ["edit"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "leads.reassign",
    module: "Leads",
    featureName: "Reassign Lead Owner",
    description: "Reassign single or bulk leads between officers and branches.",
    supportedActions: ["edit", "approve"],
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
    permKey: "attendance.checkin",
    module: "Attendance",
    featureName: "GPS Shift Check-In / Check-Out",
    description: "Record daily GPS shift attendance and customer site visits.",
    supportedActions: ["view", "create", "edit"],
    defaultScope: "OWN",
    featureEnabled: true
  },
  {
    permKey: "attendance.team_view",
    module: "Attendance",
    featureName: "View Team Attendance & Map",
    description: "Inspect field officer attendance logs and geo-tagged site visit pins.",
    supportedActions: ["view", "export"],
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
    description: "View employee, branch, product, conversion, and disbursement reports.",
    supportedActions: ["view"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "reports.export",
    module: "Reports",
    featureName: "Export CSV / MIS Downloads",
    description: "Download CSV MIS exports from Leads, KYC, Attendance, and Reports.",
    supportedActions: ["export"],
    defaultScope: "BRANCH",
    featureEnabled: true
  },
  {
    permKey: "branches.manage",
    module: "Organization",
    featureName: "Manage Branches & Areas",
    description: "Create/update branches, pin codes, service areas, and branch managers.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "employees.manage",
    module: "Employees",
    featureName: "Manage Employees & Invites",
    description: "Invite employees, edit targets/assignments, and activate or deactivate staff.",
    supportedActions: ["view", "create", "edit", "delete"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "permissions.manage",
    module: "Security",
    featureName: "Centralized Permission Control",
    description: "Configure role permissions, user overrides, and global feature kill-switches.",
    supportedActions: ["view", "create", "edit", "delete", "approve"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "audit.view",
    module: "Security",
    featureName: "Audit & Security Center",
    description: "Inspect immutable admin activity logs, permission changes, and auth events.",
    supportedActions: ["view", "export"],
    defaultScope: "GLOBAL",
    featureEnabled: true
  },
  {
    permKey: "settings.manage",
    module: "Settings",
    featureName: "System, Catalog & DSA Settings",
    description: "Configure loan products, DSA partners, SLA thresholds, and targets.",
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
    map["attendance.checkin"] = makePermEntry("ALLOW", ["view", "create", "edit"], "OWN");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "OWN");
  } else if (roleCode === "CPA") {
    map["dashboard.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["leads.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["leads.edit"] = makePermEntry("ALLOW", ["edit"], "BRANCH");
    map["kyc.review"] = makePermEntry("ALLOW", ["view", "approve", "reject"], "BRANCH");
    map["kyc.pan_unmask"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "BRANCH");
    map["reports.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
  } else if (roleCode === "BM") {
    map["dashboard.view"] = makePermEntry("ALLOW", ["view", "export"], "BRANCH");
    map["leads.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["leads.create"] = makePermEntry("ALLOW", ["create"], "BRANCH");
    map["leads.edit"] = makePermEntry("ALLOW", ["edit"], "BRANCH");
    map["leads.reassign"] = makePermEntry("ALLOW", ["edit", "approve"], "BRANCH");
    map["kyc.upload"] = makePermEntry("ALLOW", ["create", "edit"], "BRANCH");
    map["kyc.review"] = makePermEntry("ALLOW", ["view", "approve", "reject"], "BRANCH");
    map["kyc.pan_unmask"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["attendance.checkin"] = makePermEntry("ALLOW", ["view", "create", "edit"], "OWN");
    map["attendance.team_view"] = makePermEntry("ALLOW", ["view", "export"], "BRANCH");
    map["calculators.use"] = makePermEntry("ALLOW", ["view", "create"], "BRANCH");
    map["reports.view"] = makePermEntry("ALLOW", ["view"], "BRANCH");
    map["reports.export"] = makePermEntry("ALLOW", ["export"], "BRANCH");
  } else if (roleCode === "COO" || roleCode === "CEO") {
    for (const item of PERMISSION_CATALOG) {
      if (!["permissions.manage", "leads.delete", "settings.manage"].includes(item.permKey)) {
        map[item.permKey] = makePermEntry("ALLOW", item.supportedActions, "GLOBAL");
      }
    }
    map["employees.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["branches.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
    map["settings.manage"] = makePermEntry("ALLOW", ["view"], "GLOBAL");
  } else if (roleCode === "ADMIN") {
    for (const item of PERMISSION_CATALOG) {
      map[item.permKey] = makePermEntry("ALLOW", item.supportedActions, "GLOBAL");
    }
  }
  return map;
}

export function evaluatePermission({ roleCode, isAdminFlag, catalogMap, rolePermsMap, userOverridesMap, permKey, action = "view" }) {
  const cat = catalogMap?.[permKey];
  // 1. Global kill-switch (Admins can still view permissions center to re-enable it)
  if (cat && cat.featureEnabled === false && permKey !== "permissions.manage") {
    return { allowed: false, scope: "OWN", source: "FEATURE_DISABLED" };
  }
  // 2. Super Admin safety guarantee for control plane
  if (isAdminFlag || roleCode === "ADMIN") {
    return { allowed: true, scope: "GLOBAL", source: "ADMIN" };
  }
  // 3. Individual Employee Override
  const overrideEntry = userOverridesMap?.[permKey];
  if (overrideEntry) {
    const actionAllowed = overrideEntry.effect === "ALLOW" && (!overrideEntry.actions || overrideEntry.actions[action] !== false);
    return {
      allowed: actionAllowed,
      scope: overrideEntry.scope || cat?.defaultScope || "OWN",
      source: "USER_OVERRIDE"
    };
  }
  // 4. Role Default Matrix
  const roleEntry = rolePermsMap?.[permKey];
  if (roleEntry) {
    const actionAllowed = roleEntry.effect === "ALLOW" && (!roleEntry.actions || roleEntry.actions[action] !== false);
    return {
      allowed: actionAllowed,
      scope: roleEntry.scope || cat?.defaultScope || "OWN",
      source: "ROLE_DEFAULT"
    };
  }
  // 5. Fallback to built-in default for role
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
      pipelineStages: ["NEW", "CONTACTED", "INTERESTED", "DOCUMENTS", "UNDERWRITING", "APPROVED", "DISBURSED", "REJECTED"],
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

export async function writeAuditLog(db, { actorUid, actorName, targetType, targetId, action, previousValue = null, newValue = null, reason, category = "SYSTEM" }) {
  const logRef = doc(collection(db, "admin_audit_logs"));
  await setDoc(logRef, {
    actorUid,
    actorName: String(actorName || "Admin").slice(0, 120),
    targetType: String(targetType || "SYSTEM").slice(0, 64),
    targetId: String(targetId || "global").slice(0, 128),
    action: String(action || "UPDATED").slice(0, 80),
    previousValue: previousValue || {},
    newValue: newValue || {},
    reason: String(reason || "Administrative update").slice(0, 500),
    category: String(category || "SYSTEM").slice(0, 40),
    createdAt: serverTimestamp()
  });
}

export function normalizeInviteId(email) {
  return ("inv_" + String(email || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "_")).slice(0, 120);
}
