/*
 * File: flms-staff-app.js
 * Application: FLMS Staff & Corporate Web App
 * Module: Auth, Real-Time Streams, 4-Status Lead Pipeline, Task Management, Geography, KYC & Security
 * Purpose: Powers the FLMS Staff & Corporate Web App on the shared Firebase project
 *          (gen-lang-client-0724026716) and Firestore database
 *          (ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270).
 *          Key Enterprise Behaviors:
 *            - Login ID + Password authentication only (NO Google Sign-In, NO OTP).
 *            - Mandatory first-login temporary password rotation + 24h expiry check.
 *            - Forgot Password request submission to /password_reset_requests.
 *            - Strictly 4 Lead statuses: OPEN, PENDING, APPROVED, REJECTED with legacy mapper.
 *            - Attendance completely removed (customer Site Visits retained separately under Field Ops).
 *            - Dynamic Geography hierarchy (/geo_countries, /geo_states, /geo_districts, /branches, /areas),
 *              Master Options (optionType), and A-to-Z UI Field Configurations (/ui_field_configs).
 *            - Complete Task Management (/tasks + /tasks/{id}/history) with priorities, due dates, overdue alerts.
 *            - 5-minute centralized inactivity auto sign-out + mobile keyboard scrollIntoView guard.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  enableIndexedDbPersistence,
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  Timestamp,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import {
  FLMS_CONFIG,
  UI_FIELD_CATALOG,
  esc,
  fmtInr,
  fmtTs,
  maskPan,
  maskMobile,
  normalizeLeadStatus,
  formatLeadStatusLabel,
  formatFirebaseError
} from "./flms-config.js";
import { createInactivityController } from "./flms-session.js";
import {
  signInWithLoginIdPassword,
  evaluateForcedPasswordState,
  completeForcedPasswordChange,
  submitPasswordResetRequest,
  changePasswordWithReauth,
  rememberPairedLoginId,
  getWebAuthnCapability
} from "./flms-auth.js";
import { recordAuditLog } from "./flms-audit.js";
import { computeLeadMediaTransitionUpdates } from "./flms-media-retention.js";

const app = initializeApp(FLMS_CONFIG.firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {}, FLMS_CONFIG.databaseId);

let persistenceEnabled = false;
const persistenceReady = enableIndexedDbPersistence(db)
  .then(() => { persistenceEnabled = true; })
  .catch(() => { persistenceEnabled = false; });

const $ = (id) => document.getElementById(id);

const savedTheme = localStorage.getItem("flms_theme") || "light";
if (savedTheme === "dark") document.documentElement.setAttribute("data-theme", "dark");
document.addEventListener("DOMContentLoaded", () => {
  $("btnThemeToggle")?.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    localStorage.setItem("flms_theme", next);
  });
});

const toast = (msg) => {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = "none"; }, 3400);
};

// Mobile keyboard overlap guard: scroll focused input cleanly into center of viewport
document.addEventListener("focusin", (e) => {
  const target = e.target;
  if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) {
    setTimeout(() => {
      try {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
      } catch (_) {}
    }, 220);
  }
});

const FALLBACK_PRODUCTS = [
  { id: "prod_bl", productType: "Secured", productCategory: "MSME", product: "Business Loan", productCode: "BL", purpose: "Working Capital", subPurpose: "Business Expansion", active: true },
  { id: "prod_wc", productType: "Secured", productCategory: "MSME", product: "MSME Working Capital", productCode: "WC", purpose: "Working Capital", subPurpose: "Inventory Purchase", active: true },
  { id: "prod_lap", productType: "Secured", productCategory: "Mortgage", product: "Loan Against Property", productCode: "LAP", purpose: "Asset Creation", subPurpose: "Premises Acquisition", active: true },
  { id: "prod_mtl", productType: "Secured", productCategory: "Equipment", product: "Machinery Term Loan", productCode: "MTL", purpose: "Capital Expenditure", subPurpose: "Plant & Machinery", active: true }
];

const FALLBACK_BRANCHES = [
  { id: "br_mumbai_west", name: "Mumbai West", city: "Mumbai", state: "Maharashtra", district: "Mumbai Suburban", active: true },
  { id: "br_mumbai_south", name: "Mumbai South", city: "Mumbai", state: "Maharashtra", district: "Mumbai City", active: true },
  { id: "br_thane", name: "Thane Central", city: "Thane", state: "Maharashtra", district: "Thane", active: true },
  { id: "br_pune", name: "Pune Shivajinagar", city: "Pune", state: "Maharashtra", district: "Pune", active: true },
  { id: "br_delhi_north", name: "Delhi North", city: "New Delhi", state: "Delhi", district: "North Delhi", active: true }
];

const state = {
  user: null,
  profile: null,
  isAdmin: false,
  section: "leads",
  mediaRetentionSettings: null,
  catalogMap: {},
  rolePermissions: {},
  branchPermissions: {},
  userOverrides: {},
  uiFieldConfigs: {},
  systemSettings: null,
  geoCountries: [],
  geoStates: [],
  geoDistricts: [],
  branches: [],
  branchAreas: [],
  products: [],
  dsas: [],
  masterOptions: [],
  teamUsers: [],
  leads: [],
  tasksOwnMap: {},
  tasksBranchMap: {},
  tasks: [],
  visits: [],
  alerts: [],
  selectedLead: null,
  selectedLeadDocs: [],
  newLeadDocs: [],
  editingTask: null,
  unsubs: [],
  areaUnsub: null
};

let detailDocsUnsub = null;
let detailHistoryUnsub = null;
let taskHistoryUnsub = null;
let sessionTicker = null;

function clearStreams() {
  state.unsubs.forEach((u) => u && u());
  state.unsubs = [];
  if (detailDocsUnsub) { detailDocsUnsub(); detailDocsUnsub = null; }
  if (detailHistoryUnsub) { detailHistoryUnsub(); detailHistoryUnsub = null; }
  if (taskHistoryUnsub) { taskHistoryUnsub(); taskHistoryUnsub = null; }
  if (state.areaUnsub) { state.areaUnsub(); state.areaUnsub = null; }
}

function clearSensitiveMemory() {
  state.leads = [];
  state.tasksOwnMap = {};
  state.tasksBranchMap = {};
  state.tasks = [];
  state.teamUsers = [];
  state.visits = [];
  state.alerts = [];
  state.selectedLead = null;
  state.selectedLeadDocs = [];
  state.newLeadDocs = [];
  state.editingTask = null;
}

/** Evaluates staff permission precedence: Kill-Switch > Admin > Employee Override > Branch Override > Role > Fallback. */
function hasStaffPerm(permKey, action = "view", fallback = true) {
  const cat = state.catalogMap?.[permKey];
  if (cat && cat.featureEnabled === false && permKey !== "permissions.manage") return false;
  if (state.isAdmin || state.profile?.role === "ADMIN") return true;

  const ov = state.userOverrides?.[permKey];
  if (ov) {
    return ov.effect === "ALLOW" && (!ov.actions || ov.actions[action] !== false);
  }
  const brId = state.profile?.branchId;
  const brOv = brId ? state.branchPermissions?.[brId]?.overrides?.[permKey] : null;
  if (brOv) {
    return brOv.effect === "ALLOW" && (!brOv.actions || brOv.actions[action] !== false);
  }
  const rolePerms = state.rolePermissions?.[state.profile?.role]?.permissions || {};
  const rp = rolePerms[permKey];
  if (rp) {
    return rp.effect === "ALLOW" && (!rp.actions || rp.actions[action] !== false);
  }
  return fallback;
}

/** Evaluates Admin A-to-Z field configurator precedence: Employee > Branch > Role > Catalog Default. */
function getFieldRule(fieldKey) {
  const cat = UI_FIELD_CATALOG.find((f) => f.key === fieldKey) || {
    key: fieldKey,
    defaultVisible: true,
    defaultRequired: false,
    defaultEditable: true
  };
  const rule = {
    visible: cat.defaultVisible !== false,
    required: Boolean(cat.defaultRequired),
    editable: cat.defaultEditable !== false
  };
  const roleCode = state.profile?.role || "RM";
  const branchId = state.profile?.branchId || "";
  const uid = state.user?.uid || "";

  const rCfg = state.uiFieldConfigs?.[`ROLE_${roleCode}`]?.fields?.[fieldKey];
  if (rCfg) Object.assign(rule, { visible: rCfg.visible !== false, required: Boolean(rCfg.required), editable: rCfg.editable !== false });
  const bCfg = branchId ? state.uiFieldConfigs?.[`BRANCH_${branchId}`]?.fields?.[fieldKey] : null;
  if (bCfg) Object.assign(rule, { visible: bCfg.visible !== false, required: Boolean(bCfg.required), editable: bCfg.editable !== false });
  const eCfg = uid ? state.uiFieldConfigs?.[`EMP_${uid}`]?.fields?.[fieldKey] : null;
  if (eCfg) Object.assign(rule, { visible: eCfg.visible !== false, required: Boolean(eCfg.required), editable: eCfg.editable !== false });
  return rule;
}

function applyUiFieldRules() {
  const nameRule = getFieldRule("lead.customerName");
  const mobRule = getFieldRule("lead.mobile");
  const panRule = getFieldRule("lead.panNumber");
  const dsaRule = getFieldRule("lead.dsaId");
  const incRule = getFieldRule("lead.incorporationDate");
  const geoRule = getFieldRule("lead.geography");
  const amtRule = getFieldRule("lead.loanAmount");
  const sancRule = getFieldRule("lead.sanctionedDisbursed");
  const taskAssignRule = getFieldRule("tasks.assignSection");

  $("wrapNewCustName")?.classList.toggle("hidden", !nameRule.visible);
  if ($("newCustName")) $("newCustName").disabled = !nameRule.editable;

  $("wrapNewMobile")?.classList.toggle("hidden", !mobRule.visible);
  if ($("newMobile")) $("newMobile").disabled = !mobRule.editable;

  $("wrapNewPan")?.classList.toggle("hidden", !panRule.visible);
  if ($("newPan")) $("newPan").disabled = !panRule.editable;

  $("wrapNewDsa")?.classList.toggle("hidden", !dsaRule.visible);
  if ($("newDsaSelect")) $("newDsaSelect").disabled = !dsaRule.editable;

  $("wrapNewIncorpDate")?.classList.toggle("hidden", !incRule.visible);
  if ($("newIncorporationDate")) $("newIncorporationDate").disabled = !incRule.editable;

  ["wrapNewGeoCountry", "wrapNewGeoState", "wrapNewGeoDistrict", "wrapNewGeoArea", "wrapNewGeoAreaText", "wrapNewGeoPin", "wrapNewGeoCity"]
    .forEach((id) => $(id)?.classList.toggle("hidden", !geoRule.visible));
  ["newCountrySelect", "newStateSelect", "newDistrictSelect", "newAreaPreset", "newArea", "newPinCode", "newCity"]
    .forEach((id) => { if ($(id)) $(id).disabled = !geoRule.editable; });

  $("wrapNewLoanAmt")?.classList.toggle("hidden", !amtRule.visible);
  if ($("newLoanAmt")) $("newLoanAmt").disabled = !amtRule.editable;

  $("wrapDetailSanctioned")?.classList.toggle("hidden", !sancRule.visible);
  $("wrapDetailDisbursed")?.classList.toggle("hidden", !sancRule.visible);
  if ($("detailSanctionedAmt")) $("detailSanctionedAmt").disabled = !sancRule.editable;
  if ($("detailDisbursedAmt")) $("detailDisbursedAmt").disabled = !sancRule.editable;

  if ($("wrapTaskAssign")) {
    $("wrapTaskAssign").classList.toggle("hidden", !taskAssignRule.visible);
  }
}

function applyStaffPermissions() {
  const role = state.profile?.role || "RM";
  const isExecOrMgr = state.isAdmin || FLMS_CONFIG.portalEligibleRoles.includes(role);
  const canCreateLead = hasStaffPerm("leads.create", "create", true);
  const canEditLead = hasStaffPerm("leads.edit", "edit", true);
  const canReassign = hasStaffPerm("leads.reassign", "reassign", hasStaffPerm("leads.reassign", "edit", isExecOrMgr && role !== "CPA"));
  const canCalc = hasStaffPerm("calculators.use", "view", true);
  const canKycUpload = hasStaffPerm("kyc.upload", "create", true);
  const canTasksView = hasStaffPerm("tasks.view", "view", true);
  const canTasksCreate = hasStaffPerm("tasks.create", "create", true);

  $("btnNewLead")?.classList.toggle("hidden", !canCreateLead);
  $("leadScopeFilter")?.classList.toggle("hidden", !isExecOrMgr);
  $("detailEditPanel")?.classList.toggle("hidden", !canEditLead);
  $("reassignSection")?.classList.toggle("hidden", !canReassign);
  $("btnOpenAdminPortal")?.classList.toggle("hidden", !isExecOrMgr);
  $("sidebarAdminLink")?.classList.toggle("hidden", !isExecOrMgr);

  document.querySelector('.nav-item[data-section="calculators"]')?.classList.toggle("hidden", !canCalc);
  document.querySelector('.nav-item[data-section="tasks"]')?.classList.toggle("hidden", !canTasksView);
  $("btnNewTask")?.classList.toggle("hidden", !canTasksCreate);

  if ($("btnTriggerCamera")) $("btnTriggerCamera").disabled = !canKycUpload;
  if ($("btnTriggerUpload")) $("btnTriggerUpload").disabled = !canKycUpload;
  applyUiFieldRules();
}

// 5-Minute Inactivity Auto Sign-Out Controller
const sessionCtrl = createInactivityController({
  portalName: "STAFF_WEB",
  onWarning: (secs) => {
    if ($("sessionWarnSeconds")) $("sessionWarnSeconds").textContent = String(secs);
    $("sessionWarningBackdrop")?.classList.add("open");
  },
  onHideWarning: () => {
    $("sessionWarningBackdrop")?.classList.remove("open");
  },
  onTimeout: async () => {
    $("sessionWarningBackdrop")?.classList.remove("open");
    $("forcePwBackdrop")?.classList.remove("open");
    clearStreams();
    clearSensitiveMemory();
    closeAllModals();
    if (auth.currentUser) {
      await logAuthEvent(auth.currentUser.uid, auth.currentUser.email, "SESSION_TIMEOUT", "Auto signed out after 5 minutes of inactivity");
      await signOut(auth).catch(() => {});
    }
    const info = $("authInfo");
    if (info) {
      info.textContent = "Signed out automatically after 5 minutes of inactivity to protect customer KYC data.";
      info.classList.remove("hidden");
    }
  }
});

function startIdlePillUpdater() {
  clearInterval(sessionTicker);
  sessionTicker = setInterval(() => {
    const pill = $("sessionCountdownPill");
    if (!pill || !state.user) return;
    const remSec = Math.ceil(sessionCtrl.getRemainingMs() / 1000);
    const m = Math.floor(remSec / 60);
    const s = String(remSec % 60).padStart(2, "0");
    pill.textContent = `Idle: ${m}:${s}`;
    pill.classList.toggle("warn", remSec <= 60);
  }, 1000);
}

function updateConnPill() {
  const pill = $("connPill");
  if (!pill) return;
  if (!navigator.onLine) {
    pill.textContent = persistenceEnabled ? "Offline · Cached" : "Offline";
    pill.classList.add("offline");
  } else {
    pill.textContent = "Live Sync";
    pill.classList.remove("offline");
  }
}
window.addEventListener("online", updateConnPill);
window.addEventListener("offline", updateConnPill);

function closeAllModals() {
  document.querySelectorAll(".modal-backdrop").forEach((b) => b.classList.remove("open"));
}

const SECTION_LABELS = {
  leads: "Leads & Pipeline",
  kyc: "KYC & Photos Desk",
  tasks: "Tasks & Follow-ups",
  visits: "Customer Site Visits",
  calculators: "Loan & Eligibility Calculators",
  alerts: "Alerts & Overdue Reminders",
  profile: "My Officer Profile & Security"
};

function switchSection(sec) {
  state.section = sec;
  document.querySelectorAll(".nav-item[data-section]").forEach((n) => n.classList.toggle("active", n.dataset.section === sec));
  document.querySelectorAll(".staff-section").forEach((s) => s.classList.add("hidden"));
  $(`sec_${sec}`)?.classList.remove("hidden");
  $("sidebarNav")?.classList.remove("mobile-open");

  const label = SECTION_LABELS[sec] || "Staff Workspace";
  if ($("topbarSectionTitle")) $("topbarSectionTitle").textContent = label;
  if ($("topbarBreadcrumb")) $("topbarBreadcrumb").textContent = `FLMS Staff / ${label}`;

  if (sec === "profile") renderProfile();
  if (sec === "alerts") renderAlertsSection();
  if (sec === "visits") renderSiteVisits();
  if (sec === "tasks") renderTasksSection();
  if (sec === "kyc") renderKycDesk();
}

$("btnMobileMenu")?.addEventListener("click", () => $("sidebarNav")?.classList.toggle("mobile-open"));
$("btnToggleSidebar")?.addEventListener("click", () => {
  $("sidebarNav")?.classList.toggle("collapsed");
  document.body.classList.toggle("sidebar-collapsed");
});
document.querySelectorAll(".nav-item[data-section]").forEach((btn) => {
  btn.addEventListener("click", () => switchSection(btn.dataset.section));
});
$("btnStaffTopProfile")?.addEventListener("click", () => switchSection("profile"));
$("btnStaffAlerts")?.addEventListener("click", () => switchSection("alerts"));

$("globalStaffSearch")?.addEventListener("input", (e) => {
  if ($("leadSearch")) $("leadSearch").value = e.target.value;
  if (state.section !== "leads") switchSection("leads");
  renderLeads();
});

$("btnSessionExtend")?.addEventListener("click", () => sessionCtrl.extendSession());
$("btnSessionSignOutNow")?.addEventListener("click", () => {
  sessionCtrl.stop();
  signOut(auth);
});

// ==================== AUTHENTICATION (Login ID + Password Only) ====================
$("btnToggleStaffPw")?.addEventListener("click", () => {
  const inp = $("staffLoginPassword");
  if (!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
  $("btnToggleStaffPw").textContent = inp.type === "password" ? "Show" : "Hide";
});

$("staffPasswordLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("authError")?.classList.add("hidden");
  $("authInfo")?.classList.add("hidden");
  const btn = $("btnStaffPasswordSignIn");
  btn.disabled = true;
  btn.textContent = "Signing in...";
  try {
    await signInWithLoginIdPassword({
      auth,
      identifier: $("staffLoginIdentifier").value.trim(),
      password: $("staffLoginPassword").value
    });
  } catch (err) {
    $("authError").textContent = formatFirebaseError(err, "Invalid Login ID or password.");
    $("authError")?.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
});

$("btnForgotStaffPw")?.addEventListener("click", async () => {
  $("authError")?.classList.add("hidden");
  $("authInfo")?.classList.add("hidden");
  const identifier = $("staffLoginIdentifier")?.value.trim();
  try {
    const reqId = await submitPasswordResetRequest({
      db,
      loginId: identifier,
      contactNote: "Requested reset from Staff Web App login screen",
      portal: "STAFF_WEB"
    });
    $("authInfo").textContent = `Password reset request (${reqId.slice(0, 8)}) logged for "${identifier}". Your Administrator will issue a fresh temporary password.`;
    $("authInfo")?.classList.remove("hidden");
  } catch (err) {
    $("authError").textContent = formatFirebaseError(err, err.message);
    $("authError")?.classList.remove("hidden");
  }
});

$("btnSignOut")?.addEventListener("click", async () => {
  sessionCtrl.stop();
  clearInterval(sessionTicker);
  clearStreams();
  clearSensitiveMemory();
  await signOut(auth);
});

$("btnStaffForceSignOut")?.addEventListener("click", async () => {
  $("forcePwBackdrop")?.classList.remove("open");
  sessionCtrl.stop();
  await signOut(auth);
});

$("btnStaffForceSave")?.addEventListener("click", async () => {
  const errBox = $("staffForcePwErr");
  const btn = $("btnStaffForceSave");
  errBox?.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Updating Password...";
  try {
    await completeForcedPasswordChange({
      auth,
      db,
      currentTempPassword: $("staffForceOldPw").value,
      newPassword: $("staffForceNewPw1").value,
      confirmPassword: $("staffForceNewPw2").value
    });
    if (state.profile) {
      state.profile.mustChangePassword = false;
      state.profile.tempPasswordUsed = true;
    }
    $("staffForceOldPw").value = "";
    $("staffForceNewPw1").value = "";
    $("staffForceNewPw2").value = "";
    $("forcePwBackdrop")?.classList.remove("open");
    toast("Password rotated successfully! Entering FLMS Staff Workspace.");
    enterStaffWorkspace(auth.currentUser);
  } catch (err) {
    errBox.textContent = err.message || "Failed to update password.";
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Update Password & Continue";
  }
});

async function logAuthEvent(uid, email, outcome, details) {
  try {
    await setDoc(doc(collection(db, "auth_events")), {
      uid,
      email: email || "",
      portal: "STAFF_WEB",
      outcome,
      details,
      createdAt: serverTimestamp()
    });
  } catch (_) {}
}

function enterStaffWorkspace(user) {
  $("loginShell")?.classList.add("hidden");
  $("staffShell")?.classList.remove("hidden");
  $("userPill").textContent = `${state.profile.name} · ${state.profile.role}`;
  updateConnPill();

  sessionCtrl.start();
  startIdlePillUpdater();
  applyStaffPermissions();
  switchSection(state.section || "leads");
  startRealtimeStreams(user.uid, state.profile.role, state.profile.branchId);
}

onAuthStateChanged(auth, async (user) => {
  clearStreams();
  sessionCtrl.stop();
  clearInterval(sessionTicker);
  $("forcePwBackdrop")?.classList.remove("open");
  state.user = user;

  if (!user) {
    clearSensitiveMemory();
    $("loginShell")?.classList.remove("hidden");
    $("staffShell")?.classList.add("hidden");
    return;
  }

  await persistenceReady;

  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef).catch(() => null);
  const adminDocSnap = await getDoc(doc(db, "admins", user.uid)).catch(() => null);

  if (!userSnap || !userSnap.exists()) {
    await logAuthEvent(user.uid, user.email, "DENIED", "Unprovisioned account attempted Staff Web login");
    $("authError").textContent = "Employee profile not provisioned. Ask your FLMS Administrator to create your Login ID and temporary password.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  state.profile = userSnap.data();

  if (state.profile?.status === "INACTIVE" || state.profile?.status === "ARCHIVED" || state.profile?.archived === true) {
    await logAuthEvent(user.uid, user.email, "DENIED", `Disabled/archived employee (${state.profile?.status}) blocked`);
    $("authError").textContent = "Your account has been deactivated or archived by an Administrator. Contact your Admin to restore access.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  const pwState = evaluateForcedPasswordState(state.profile);
  if (pwState.mustChange && pwState.expired) {
    await logAuthEvent(user.uid, user.email, "DENIED", "Expired 24h temporary password login blocked");
    $("authError").textContent = "Your 24-hour temporary password has expired. Click 'Forgot Password?' to request a fresh temporary password from Admin.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  state.isAdmin = Boolean(adminDocSnap?.exists()) || state.profile?.role === "ADMIN";
  if (state.profile?.loginId && user.email) {
    rememberPairedLoginId(state.profile.loginId, user.email);
  }
  updateDoc(userRef, { lastLoginAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch(() => {});
  await logAuthEvent(user.uid, user.email, "SUCCESS", `Signed into Staff Web App as ${state.profile?.role || "RM"}`);

  if (pwState.mustChange) {
    $("loginShell")?.classList.add("hidden");
    $("staffShell")?.classList.remove("hidden");
    $("staffForcePwErr")?.classList.add("hidden");
    $("forcePwBackdrop")?.classList.add("open");
    return;
  }

  enterStaffWorkspace(user);
});

// ==================== REALTIME FIRESTORE STREAMS ====================
function rebuildMergedTasks() {
  const merged = { ...state.tasksOwnMap, ...state.tasksBranchMap };
  state.tasks = Object.values(merged).sort((a, b) => {
    const aMs = a.dueAt?.seconds || 0;
    const bMs = b.dueAt?.seconds || 0;
    return aMs - bMs;
  });
  updateNavAndAlertsBadges();
  renderTasksSection();
  if (state.section === "alerts") renderAlertsSection();
}

function startRealtimeStreams(uid, role, branchId) {
  const isGlobal = state.isAdmin || FLMS_CONFIG.globalScopeRoles.includes(role);
  const isBranchMgr = ["BM", "CPA"].includes(role);

  state.unsubs.push(onSnapshot(doc(db, "users", uid), async (snap) => {
    if (!snap.exists()) return;
    const p = snap.data();
    if (p.status === "INACTIVE" || p.status === "ARCHIVED" || p.archived === true) {
      toast("Your account was deactivated or archived. Signing out.");
      sessionCtrl.stop();
      await signOut(auth);
      return;
    }
    state.profile = p;
    state.isAdmin = state.isAdmin || p.role === "ADMIN";
    $("userPill").textContent = `${p.name} · ${p.role}`;
    applyStaffPermissions();
    if (state.section === "profile") renderProfile();
  }));

  if (isGlobal || isBranchMgr) {
    const teamQ = isGlobal
      ? collection(db, "users")
      : query(collection(db, "users"), where("branchId", "==", branchId || ""));
    state.unsubs.push(onSnapshot(teamQ, (snap) => {
      state.teamUsers = snap.docs.map((d) => d.data())
        .filter((u) => (u.status || "ACTIVE") === "ACTIVE" && !u.archived)
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      populateTeamSelectors();
    }, () => {
      state.teamUsers = state.profile ? [state.profile] : [];
      populateTeamSelectors();
    }));
  } else {
    state.teamUsers = state.profile ? [state.profile] : [];
    populateTeamSelectors();
  }

  state.unsubs.push(onSnapshot(collection(db, "permission_catalog"), (snap) => {
    const m = {};
    snap.docs.forEach((d) => { m[d.id] = d.data(); });
    state.catalogMap = m;
    applyStaffPermissions();
  }));

  state.unsubs.push(onSnapshot(doc(db, "role_permissions", role || "RM"), (snap) => {
    if (snap.exists()) state.rolePermissions[role || "RM"] = snap.data();
    applyStaffPermissions();
  }));

  state.unsubs.push(onSnapshot(collection(db, "branch_permissions"), (snap) => {
    const m = {};
    snap.docs.forEach((d) => { m[d.id] = d.data(); });
    state.branchPermissions = m;
    applyStaffPermissions();
  }));

  state.unsubs.push(onSnapshot(doc(db, "user_permissions", uid), (snap) => {
    state.userOverrides = snap.exists() ? (snap.data().overrides || {}) : {};
    applyStaffPermissions();
  }));

  state.unsubs.push(onSnapshot(collection(db, "ui_field_configs"), (snap) => {
    const m = {};
    snap.docs.forEach((d) => { m[d.id] = d.data(); });
    state.uiFieldConfigs = m;
    applyUiFieldRules();
  }));

  state.unsubs.push(onSnapshot(doc(db, "system_settings", "global"), (snap) => {
    state.systemSettings = snap.exists() ? snap.data() : null;
  }));

  state.unsubs.push(onSnapshot(doc(db, "system_settings", "media_retention"), (snap) => {
    state.mediaRetentionSettings = snap.exists() ? snap.data() : null;
  }));

  state.unsubs.push(onSnapshot(collection(db, "geo_countries"), (snap) => {
    state.geoCountries = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.active !== false && !x.archived);
    populateGeoDropdowns();
  }));

  state.unsubs.push(onSnapshot(collection(db, "geo_states"), (snap) => {
    state.geoStates = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.active !== false && !x.archived);
    populateGeoDropdowns();
  }));

  state.unsubs.push(onSnapshot(collection(db, "geo_districts"), (snap) => {
    state.geoDistricts = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => x.active !== false && !x.archived);
    populateGeoDropdowns();
  }));

  state.unsubs.push(onSnapshot(collection(db, "loan_catalog"), (snap) => {
    state.products = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.active !== false && !p.archived);
    populateDynamicLeadDropdowns();
  }));

  state.unsubs.push(onSnapshot(collection(db, "branches"), (snap) => {
    state.branches = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((b) => b.active !== false && !b.archived);
    populateDynamicLeadDropdowns();
    populateTaskBranchFilter();
  }));

  state.unsubs.push(onSnapshot(collection(db, "dsa_partners"), (snap) => {
    state.dsas = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((d) => d.active !== false && !d.archived);
    populateDynamicLeadDropdowns();
  }));

  state.unsubs.push(onSnapshot(collection(db, "master_options"), (snap) => {
    state.masterOptions = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((o) => o.active !== false && !o.archived);
    populateDynamicLeadDropdowns();
  }));

  let leadsQuery;
  if ((isGlobal || isBranchMgr) && $("leadScopeFilter")?.value === "BRANCH") {
    leadsQuery = isGlobal
      ? collection(db, "leads")
      : query(collection(db, "leads"), where("branchId", "==", branchId));
  } else {
    leadsQuery = query(collection(db, "leads"), where("ownerId", "==", uid));
  }

  state.unsubs.push(onSnapshot(leadsQuery, (snap) => {
    state.leads = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    updateNavAndAlertsBadges();
    renderLeads();
    renderKycDesk();
    populateLeadSelects();
  }, (err) => console.error("Leads stream:", err)));

  if (isGlobal) {
    state.unsubs.push(onSnapshot(collection(db, "tasks"), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = { id: d.id, ...d.data() }; });
      state.tasksOwnMap = m;
      state.tasksBranchMap = {};
      rebuildMergedTasks();
    }));
  } else {
    state.unsubs.push(onSnapshot(query(collection(db, "tasks"), where("ownerId", "==", uid)), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = { id: d.id, ...d.data() }; });
      state.tasksOwnMap = m;
      rebuildMergedTasks();
    }));
    if (isBranchMgr && branchId) {
      state.unsubs.push(onSnapshot(query(collection(db, "tasks"), where("branchId", "==", branchId)), (snap) => {
        const m = {};
        snap.docs.forEach((d) => { m[d.id] = { id: d.id, ...d.data() }; });
        state.tasksBranchMap = m;
        rebuildMergedTasks();
      }));
    }
  }

  state.unsubs.push(onSnapshot(query(collection(db, "site_visits"), where("ownerId", "==", uid)), (snap) => {
    state.visits = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.checkedInAt?.seconds || 0) - (a.checkedInAt?.seconds || 0));
    renderSiteVisits();
  }));

  state.unsubs.push(onSnapshot(query(collection(db, "alerts"), where("recipientId", "==", uid)), (snap) => {
    state.alerts = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    updateNavAndAlertsBadges();
    if (state.section === "alerts") renderAlertsSection();
  }));
}

$("leadScopeFilter")?.addEventListener("change", () => {
  if (!state.user) return;
  clearStreams();
  startRealtimeStreams(state.user.uid, state.profile.role, state.profile.branchId);
});

function subscribeBranchAreas(branchId) {
  if (state.areaUnsub) {
    state.areaUnsub();
    state.areaUnsub = null;
  }
  if (!branchId) {
    state.branchAreas = [];
    renderBranchAreaOptions();
    return;
  }
  state.areaUnsub = onSnapshot(collection(db, "branches", branchId, "areas"), (snap) => {
    state.branchAreas = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.active !== false && !a.archived);
    renderBranchAreaOptions();
  });
}

// ==================== DYNAMIC GEOGRAPHY & MASTER OPTIONS ====================
function populateGeoDropdowns() {
  const cEl = $("newCountrySelect");
  const sEl = $("newStateSelect");
  const dEl = $("newDistrictSelect");
  if (!cEl || !sEl || !dEl) return;

  const countries = state.geoCountries.length ? state.geoCountries : [{ id: "country_in", name: "India", code: "IN" }];
  const prevC = cEl.value || countries[0].id;
  cEl.innerHTML = countries.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.code)})</option>`).join("");
  if ([...cEl.options].some((o) => o.value === prevC)) cEl.value = prevC;

  const selectedCountry = cEl.value;
  const statesForCountry = state.geoStates.filter((s) => !s.countryId || s.countryId === selectedCountry);
  const stateList = statesForCountry.length
    ? statesForCountry
    : [{ id: "state_mh", name: "Maharashtra", code: "MH" }, { id: "state_dl", name: "Delhi", code: "DL" }];
  const prevS = sEl.value;
  sEl.innerHTML = stateList.map((s) => `<option value="${esc(s.name)}" data-sid="${esc(s.id)}">${esc(s.name)}</option>`).join("");
  if (prevS && [...sEl.options].some((o) => o.value === prevS)) sEl.value = prevS;

  const selectedStateOpt = sEl.options[sEl.selectedIndex];
  const selectedSid = selectedStateOpt?.dataset.sid || "";
  const distsForState = state.geoDistricts.filter((d) => !selectedSid || d.stateId === selectedSid || d.stateName === sEl.value);
  const prevD = dEl.value;
  if (distsForState.length) {
    dEl.innerHTML = distsForState.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join("");
    if (prevD && [...dEl.options].some((o) => o.value === prevD)) dEl.value = prevD;
  } else {
    dEl.innerHTML = `<option value="${esc($("newCity")?.value || "Mumbai")}">${esc($("newCity")?.value || "Mumbai")}</option>`;
  }
}

$("newCountrySelect")?.addEventListener("change", populateGeoDropdowns);
$("newStateSelect")?.addEventListener("change", populateGeoDropdowns);

function getMasterOptionList(optType, fallbackLabels) {
  const dyn = state.masterOptions
    .filter((o) => (o.optionType || o.category) === optType)
    .map((o) => o.label);
  const merged = [...dyn];
  fallbackLabels.forEach((lbl) => {
    if (!merged.some((x) => x.toLowerCase() === lbl.toLowerCase())) merged.push(lbl);
  });
  return merged;
}

function populateDynamicLeadDropdowns() {
  const products = state.products.length ? state.products : FALLBACK_PRODUCTS;
  const prodEl = $("newProduct");
  if (prodEl) {
    const prev = prodEl.value;
    prodEl.innerHTML = products.map((p) => `
      <option value="${esc(p.product)}"
        data-type="${esc(p.productType)}"
        data-cat="${esc(p.productCategory)}"
        data-code="${esc(p.productCode)}"
        data-purpose="${esc(p.purpose)}"
        data-sub="${esc(p.subPurpose)}">${esc(p.product)} (${esc(p.productCode)})</option>
    `).join("");
    if (prev && [...prodEl.options].some((o) => o.value === prev)) prodEl.value = prev;
  }

  const branches = state.branches.length ? state.branches : FALLBACK_BRANCHES;
  const brEl = $("newBranchSelect");
  if (brEl) {
    const prevBr = brEl.value;
    const defaultVal = state.profile?.branchId ? `${state.profile.branchId}|${state.profile.branchName}` : "";
    brEl.innerHTML = branches.map((b) => `<option value="${esc(b.id)}|${esc(b.name)}" data-city="${esc(b.city || "")}" data-state="${esc(b.state || "")}" data-district="${esc(b.district || b.city || "")}">${esc(b.name)} (${esc(b.city || "Branch")})</option>`).join("");
    if (prevBr && [...brEl.options].some((o) => o.value === prevBr)) {
      brEl.value = prevBr;
    } else if (defaultVal && [...brEl.options].some((o) => o.value === defaultVal)) {
      brEl.value = defaultVal;
    }
    const activeOpt = brEl.options[brEl.selectedIndex];
    const activeBrId = (brEl.value || "").split("|")[0];
    if (activeOpt?.dataset.city && $("newCity") && !$("newCity").value) $("newCity").value = activeOpt.dataset.city;
    if (activeBrId) subscribeBranchAreas(activeBrId);
  }

  const dsaEl = $("newDsaSelect");
  if (dsaEl) {
    const prevDsa = dsaEl.value;
    dsaEl.innerHTML = `<option value="">Direct / No DSA Partner</option>` +
      state.dsas.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} (${esc(d.dsaCode)})</option>`).join("");
    if (prevDsa) dsaEl.value = prevDsa;
  }

  const entityEl = $("newEntityType");
  if (entityEl) {
    const prevEnt = entityEl.value;
    const ents = getMasterOptionList("ENTITY_TYPE", ["Proprietorship", "Partnership", "LLP", "Private Limited", "Individual"]);
    entityEl.innerHTML = ents.map((lbl) => `<option value="${esc(lbl)}">${esc(lbl)}</option>`).join("");
    if (prevEnt) entityEl.value = prevEnt;
  }

  const premEl = $("newPremisesType");
  if (premEl) {
    const prevPrem = premEl.value;
    const prems = getMasterOptionList("PREMISES_TYPE", ["Owned", "Rented", "Leased"]);
    premEl.innerHTML = prems.map((lbl) => `<option value="${esc(lbl)}">${esc(lbl)}</option>`).join("");
    if (prevPrem) premEl.value = prevPrem;
  }

  const docEl = $("docTypeSelect");
  if (docEl) {
    const defaults = [
      { code: "PAN_CARD", label: "PAN Card" },
      { code: "AADHAAR_FRONT", label: "Aadhaar Card (Front)" },
      { code: "AADHAAR_BACK", label: "Aadhaar Card (Back)" },
      { code: "LIVE_PROFILE_PHOTO", label: "Live Customer Photo" },
      { code: "LIVE_BUSINESS_PHOTO", label: "Live Business / Shop Photo" },
      { code: "ADDRESS_PROOF", label: "Address Proof / Utility Bill" }
    ];
    const dynDocs = state.masterOptions
      .filter((o) => (o.optionType || o.category) === "DOCUMENT_TYPE")
      .map((o) => ({ code: o.code || o.label.toUpperCase().replace(/\s+/g, "_"), label: o.label }));
    const merged = [...defaults];
    dynDocs.forEach((d) => {
      if (!merged.some((m) => m.code === d.code)) merged.push(d);
    });
    docEl.innerHTML = merged.map((d) => `<option value="${esc(d.code)}">${esc(d.label)}</option>`).join("");
  }

  populateGeoDropdowns();
}

function renderBranchAreaOptions() {
  const dl = $("branchAreasDatalist");
  const areaPick = $("newAreaPreset");
  if (dl) {
    dl.innerHTML = state.branchAreas.map((a) => `<option value="${esc(a.name)}">${esc(a.pinCode)}</option>`).join("");
  }
  if (areaPick) {
    areaPick.innerHTML = `<option value="">Custom Area / Select...</option>` +
      state.branchAreas.map((a) => `<option value="${esc(a.name)}" data-pin="${esc(a.pinCode)}">${esc(a.name)} (${esc(a.pinCode)})</option>`).join("");
  }
}

$("newBranchSelect")?.addEventListener("change", (e) => {
  const opt = e.target.options[e.target.selectedIndex];
  const brId = (e.target.value || "").split("|")[0];
  if (opt?.dataset.city && $("newCity")) $("newCity").value = opt.dataset.city;
  if (opt?.dataset.state && $("newStateSelect") && [...$("newStateSelect").options].some((o) => o.value === opt.dataset.state)) {
    $("newStateSelect").value = opt.dataset.state;
    populateGeoDropdowns();
  }
  if (opt?.dataset.district && $("newDistrictSelect") && [...$("newDistrictSelect").options].some((o) => o.value === opt.dataset.district)) {
    $("newDistrictSelect").value = opt.dataset.district;
  }
  subscribeBranchAreas(brId);
});

$("newAreaPreset")?.addEventListener("change", (e) => {
  const opt = e.target.options[e.target.selectedIndex];
  if (e.target.value && $("newArea")) $("newArea").value = e.target.value;
  if (opt?.dataset.pin && $("newPinCode")) $("newPinCode").value = opt.dataset.pin;
});

function populateLeadSelects() {
  const options = state.leads.map((l) => `<option value="${esc(l.id)}">${esc(l.leadNumber)} — ${esc(l.customerName)} (${fmtInr(l.loanAmount)})</option>`).join("");
  if ($("visitLeadSelect")) {
    $("visitLeadSelect").innerHTML = `<option value="">Select Lead for Site Visit *</option>` + options;
  }
  if ($("calcAttachLeadSelect")) {
    $("calcAttachLeadSelect").innerHTML = `<option value="">Attach EMI Estimate to Lead...</option>` + options;
  }
  if ($("tkLeadSelect")) {
    $("tkLeadSelect").innerHTML = `<option value="">No Linked Lead</option>` + options;
  }
}

function populateTeamSelectors() {
  const users = state.teamUsers.length ? state.teamUsers : (state.profile ? [state.profile] : []);
  if ($("reassignEmpSelect")) {
    $("reassignEmpSelect").innerHTML = `<option value="">Pick employee to populate UID...</option>` +
      users.map((u) => `<option value="${esc(u.userId)}" data-name="${esc(u.name)}">${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("");
  }
  if ($("tkOwnerSelect")) {
    $("tkOwnerSelect").innerHTML = users.map((u) => `<option value="${esc(u.userId)}">${esc(u.name)} (${esc(u.role)} · ${esc(u.branchName)})</option>`).join("");
  }
  const empFilter = $("taskEmpFilter");
  if (empFilter) {
    const isMgr = state.isAdmin || FLMS_CONFIG.portalEligibleRoles.includes(state.profile?.role);
    empFilter.classList.toggle("hidden", !isMgr);
    empFilter.innerHTML = `<option value="ALL">All Employees</option>` +
      users.map((u) => `<option value="${esc(u.userId)}">${esc(u.name)} (${esc(u.role)})</option>`).join("");
  }
}

function populateTaskBranchFilter() {
  const brFilter = $("taskBranchFilter");
  if (!brFilter) return;
  const isGlobal = state.isAdmin || FLMS_CONFIG.globalScopeRoles.includes(state.profile?.role);
  brFilter.classList.toggle("hidden", !isGlobal);
  brFilter.innerHTML = `<option value="ALL">All Branches</option>` +
    state.branches.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("");
}

$("reassignEmpSelect")?.addEventListener("change", (e) => {
  const opt = e.target.options[e.target.selectedIndex];
  if (e.target.value) {
    $("reassignOfficerId").value = e.target.value;
    $("reassignOfficerName").value = opt?.dataset.name || "";
  }
});

function isTaskOverdue(t) {
  const st = t.status || (t.completed ? "COMPLETED" : "OPEN");
  const dueMs = t.dueAt?.toMillis ? t.dueAt.toMillis() : t.dueAt?.seconds ? t.dueAt.seconds * 1000 : 0;
  return st !== "COMPLETED" && dueMs > 0 && dueMs < Date.now();
}

function updateNavAndAlertsBadges() {
  if ($("navMyLeadsCount")) $("navMyLeadsCount").textContent = String(state.leads.length);
  const activeTaskCnt = state.tasks.filter((t) => (t.status || (t.completed ? "COMPLETED" : "OPEN")) !== "COMPLETED").length;
  if ($("navTasksCount")) $("navTasksCount").textContent = String(activeTaskCnt);

  const nowMs = Date.now();
  const overdueLeadsCount = state.leads.filter((l) => {
    const fMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    const normSt = normalizeLeadStatus(l.status);
    return fMs > 0 && fMs < nowMs && normSt !== "APPROVED" && normSt !== "REJECTED";
  }).length;
  const overdueTasksCount = state.tasks.filter((t) => isTaskOverdue(t)).length;
  const unreadAlerts = state.alerts.filter((a) => !a.read).length + overdueLeadsCount + overdueTasksCount;
  if ($("staffAlertsCount")) $("staffAlertsCount").textContent = String(unreadAlerts);
  if ($("navAlertsCount")) $("navAlertsCount").textContent = String(unreadAlerts);
}

// ==================== LEADS TABLE & KPI RENDER (Strictly 4 Statuses) ====================
function filteredLeads() {
  const q = ($("leadSearch")?.value || "").trim().toLowerCase();
  const st = $("leadStatusFilter")?.value || "ALL";
  return state.leads.filter((l) => {
    const norm = normalizeLeadStatus(l.status);
    const stOk = st === "ALL" || norm === st;
    const qOk = !q ||
      (l.customerName || "").toLowerCase().includes(q) ||
      (l.leadNumber || "").toLowerCase().includes(q) ||
      (l.mobile || "").toLowerCase().includes(q) ||
      (l.panNumber || "").toLowerCase().includes(q) ||
      (l.branchName || "").toLowerCase().includes(q);
    return stOk && qOk;
  });
}

function renderLeads() {
  const rows = filteredLeads();
  const leads = state.leads;
  const pendingCount = leads.filter((l) => normalizeLeadStatus(l.status) === "PENDING").length;
  const approvedCount = leads.filter((l) => normalizeLeadStatus(l.status) === "APPROVED").length;
  const disbursedVol = leads.reduce((s, l) => {
    const amt = Number(l.disbursedAmount || (String(l.status).toUpperCase() === "DISBURSED" ? l.loanAmount : 0) || 0);
    return s + amt;
  }, 0);

  if ($("kpiMyLeads")) $("kpiMyLeads").textContent = String(leads.length);
  if ($("kpiPending")) $("kpiPending").textContent = String(pendingCount);
  if ($("kpiApproved")) $("kpiApproved").textContent = String(approvedCount);
  if ($("kpiVolume")) $("kpiVolume").textContent = fmtInr(disbursedVol);

  const tbody = $("leadsTableBody");
  if (!tbody) return;
  tbody.innerHTML = rows.map((l) => {
    const norm = normalizeLeadStatus(l.status);
    const lbl = formatLeadStatusLabel(l.status);
    return `
    <tr>
      <td>
        <strong style="color:var(--brand-purple);">${esc(l.leadNumber)}</strong><br>
        <small style="color:var(--text-muted);">${l.createdAt?.seconds ? new Date(l.createdAt.seconds * 1000).toLocaleDateString("en-IN") : "Recent"}</small>
      </td>
      <td>
        <strong>${esc(l.customerName)}</strong><br>
        <small style="color:var(--text-muted);">${maskMobile(l.mobile)}${l.panNumber ? " · " + maskPan(l.panNumber) : ""}</small>
      </td>
      <td>
        <strong>${fmtInr(l.loanAmount)}</strong><br>
        <small style="color:var(--text-muted);">${esc(l.product)}${l.disbursedAmount ? " · Disb: " + fmtInr(l.disbursedAmount) : ""}</small>
      </td>
      <td>
        ${esc(l.branchName)}<br>
        <small style="color:var(--text-muted);">${esc(l.area)}${l.state ? " · " + esc(l.state) : ""}</small>
      </td>
      <td>${esc(l.ownerName)}</td>
      <td><span class="badge ${esc(norm)}">${esc(lbl)}</span></td>
      <td><button class="btn btn-primary btn-sm btn-view-lead" data-id="${esc(l.id)}">View / Edit</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="7" class="empty-state">No leads found. Click "New Lead (Camera)" to create your first lead.</td></tr>`;

  tbody.querySelectorAll(".btn-view-lead").forEach((btn) => {
    btn.addEventListener("click", () => openLeadDetail(btn.dataset.id));
  });
}

$("leadSearch")?.addEventListener("input", renderLeads);
$("leadStatusFilter")?.addEventListener("change", renderLeads);

// ==================== IMAGE COMPRESSION & NEW LEAD ====================
async function compressImageToJPEG(file, maxWidth = 1024, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let { width, height } = img;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        const base64 = canvas.toDataURL("image/jpeg", quality);
        resolve({
          base64,
          sizeBytes: Math.round(base64.length * 0.75),
          fileName: file.name || `photo_${Date.now()}.jpg`
        });
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

$("btnTriggerCamera")?.addEventListener("click", () => $("cameraFileInput")?.click());
$("btnTriggerUpload")?.addEventListener("click", () => $("generalFileInput")?.click());
$("cameraFileInput")?.addEventListener("change", handleIncomingFile);
$("generalFileInput")?.addEventListener("change", handleIncomingFile);

async function handleIncomingFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const docType = $("docTypeSelect").value;
  try {
    toast("Compressing photo...");
    const result = await compressImageToJPEG(file);
    state.newLeadDocs.push({
      docType,
      fileName: result.fileName,
      previewBase64: result.base64,
      sizeBytes: result.sizeBytes
    });
    renderNewLeadDocPreviews();
    toast("Document photo attached!");
  } catch (err) {
    toast("Error reading image: " + err.message);
  }
  e.target.value = "";
}

function renderNewLeadDocPreviews() {
  const container = $("newLeadDocsGrid");
  const hint = $("noDocsHint");
  if (!container) return;
  if (!state.newLeadDocs.length) {
    container.innerHTML = "";
    hint?.classList.remove("hidden");
    return;
  }
  hint?.classList.add("hidden");
  container.innerHTML = state.newLeadDocs.map((d, idx) => `
    <div class="doc-preview-item">
      <button class="btn-remove-doc" type="button" data-idx="${idx}">&times;</button>
      <img src="${d.previewBase64}" alt="${esc(d.docType)}" />
      <div class="doc-preview-tag">${esc(d.docType.replace(/_/g, " "))}</div>
      <small style="color:var(--text-muted);font-size:10px;">${Math.round(d.sizeBytes / 1024)} KB</small>
    </div>
  `).join("");
  container.querySelectorAll(".btn-remove-doc").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.newLeadDocs.splice(Number(btn.dataset.idx), 1);
      renderNewLeadDocPreviews();
    });
  });
}

$("btnNewLead")?.addEventListener("click", () => {
  state.newLeadDocs = [];
  renderNewLeadDocPreviews();
  populateDynamicLeadDropdowns();
  applyUiFieldRules();
  $("newLeadBackdrop")?.classList.add("open");
});
$("btnCloseLeadModal")?.addEventListener("click", () => $("newLeadBackdrop")?.classList.remove("open"));
$("btnCancelLeadModal")?.addEventListener("click", () => $("newLeadBackdrop")?.classList.remove("open"));

$("btnSubmitNewLead")?.addEventListener("click", async () => {
  const nameRule = getFieldRule("lead.customerName");
  const mobRule = getFieldRule("lead.mobile");
  const panRule = getFieldRule("lead.panNumber");
  const geoRule = getFieldRule("lead.geography");
  const amtRule = getFieldRule("lead.loanAmount");

  const customerName = $("newCustName").value.trim() || (nameRule.visible ? "" : "Applicant");
  const mobile = $("newMobile").value.trim() || (mobRule.visible ? "" : "9999999999");
  const panNumber = $("newPan").value.trim().toUpperCase();
  const loanAmount = Math.round(Number($("newLoanAmt").value || 500000));
  const incorporationDate = $("newIncorporationDate")?.value || "";
  const productSelect = $("newProduct");
  const opt = productSelect.options[productSelect.selectedIndex];
  const product = productSelect.value || "Business Loan";
  const productType = opt?.dataset.type || "Secured";
  const productCategory = opt?.dataset.cat || "MSME";
  const productCode = opt?.dataset.code || "BL";
  const purpose = opt?.dataset.purpose || "Working Capital";
  const subPurpose = opt?.dataset.sub || "Business Expansion";

  const branchRaw = ($("newBranchSelect").value || "br_mumbai_west|Mumbai West").split("|");
  const branchId = branchRaw[0] || "br_mumbai_west";
  const branchName = branchRaw[1] || "Mumbai West";
  const countryId = $("newCountrySelect")?.value || "country_in";
  const stateName = $("newStateSelect")?.value || "Maharashtra";
  const district = $("newDistrictSelect")?.value || "Mumbai Suburban";
  const area = $("newArea").value.trim() || branchName;
  const pinCode = $("newPinCode").value.trim() || (geoRule.visible && geoRule.required ? "" : "400001");
  const city = $("newCity").value.trim() || district;
  const entityType = $("newEntityType").value || "Proprietorship";
  const premisesType = $("newPremisesType").value || "Rented";
  const addressLine = $("newAddress").value.trim() || `${area}, ${city}`;
  const dsaId = $("newDsaSelect")?.value || "";
  const kycConsent = $("newKycConsent").checked;

  if (nameRule.required && (!customerName || customerName.length < 2)) return toast("Please enter customer name (at least 2 chars).");
  if (mobRule.required && !/^[0-9]{10}$/.test(mobile)) return toast("Please enter a valid 10-digit mobile number.");
  if (panRule.required && !panNumber) return toast("PAN Number is required per Admin UI Field Rules.");
  if (panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) return toast("Invalid PAN format (e.g. ABCDE1234F).");
  if (amtRule.required && loanAmount < 10000) return toast("Minimum loan amount is ₹10,000.");
  if (geoRule.required && !/^[0-9]{6}$/.test(pinCode)) return toast("Please enter a valid 6-digit PIN code.");
  if (!kycConsent) return toast("KYC consent must be verified to proceed.");

  const btn = $("btnSubmitNewLead");
  btn.disabled = true;
  btn.textContent = "Creating Lead...";

  try {
    const counterRef = doc(db, "counters", "lead_sequence");
    let leadNumber = "";
    await runTransaction(db, async (txn) => {
      const counterSnap = await txn.get(counterRef);
      const currentNum = counterSnap.exists() ? (counterSnap.data().nextNumber || 100000) : 100000;
      const nextNum = currentNum + 1;
      txn.set(counterRef, { nextNumber: nextNum, updatedAt: serverTimestamp() });
      leadNumber = `FLMS-${String(nextNum).padStart(6, "0")}`;
    });

    const leadId = `lead_${Date.now()}`;
    const payload = {
      leadNumber,
      ownerId: state.user.uid,
      ownerName: state.profile.name,
      branchId,
      branchName,
      countryId,
      area,
      dsaId,
      customerName,
      mobile,
      entityType,
      premisesType,
      businessLocation: "Metro",
      addressLine,
      pinCode,
      city,
      state: stateName,
      district,
      productType,
      productCategory,
      product,
      productCode,
      purpose,
      subPurpose,
      loanAmount,
      status: "OPEN",
      kycConsentGiven: true,
      syncStatus: "SYNCED",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    if (panNumber) payload.panNumber = panNumber;
    if (incorporationDate) payload.incorporationDate = incorporationDate;

    const leadRef = doc(db, "leads", leadId);
    await setDoc(leadRef, payload);

    await setDoc(doc(collection(leadRef, "history")), {
      ownerId: state.user.uid,
      type: "CREATED",
      status: "OPEN",
      remark: "Lead initiated via FLMS Staff Web App with verified KYC consent.",
      followUpDateLabel: "",
      followUpType: "",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });

    for (const d of state.newLeadDocs) {
      await setDoc(doc(collection(leadRef, "documents")), {
        ownerId: state.user.uid,
        docType: d.docType,
        fileName: d.fileName,
        mimeType: "image/jpeg",
        sizeBytes: d.sizeBytes,
        localPath: `web_upload/${d.fileName}`,
        storagePath: `leads/${leadId}/documents/${d.docType}_${Date.now()}.jpg`,
        checksumSha256: "web_sha256_client_compressed",
        previewBase64: d.previewBase64,
        verificationStatus: "PENDING",
        rejectionReason: "",
        reviewedBy: "",
        consentVerified: true,
        captureSource: "CAMERA_ONLY",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Created lead ${leadNumber} for ${customerName} (${fmtInr(loanAmount)})`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "LEAD",
      action: "LEAD_CREATED",
      targetType: "LEAD",
      targetId: leadId
    }).catch(() => {});

    $("newLeadBackdrop")?.classList.remove("open");
    toast(`Lead ${leadNumber} created as Open Lead & synced!`);
  } catch (err) {
    toast(formatFirebaseError(err, "Failed to create lead."));
  } finally {
    btn.disabled = false;
    btn.textContent = "Save & Sync Lead";
  }
});

// ==================== LEAD DETAIL, EDIT, KYC REVIEW & PIPELINE ====================
async function openLeadDetail(leadId) {
  const lead = state.leads.find((l) => l.id === leadId);
  if (!lead) return;
  state.selectedLead = lead;

  const normStatus = normalizeLeadStatus(lead.status);
  const statusLabel = formatLeadStatusLabel(lead.status);

  $("detailLeadNumber").textContent = lead.leadNumber;
  $("detailLeadBadge").textContent = statusLabel;
  $("detailLeadBadge").className = `badge ${normStatus}`;
  const panSectionRule = getFieldRule("kyc.panUnmaskSection");
  const canUnmaskPan = panSectionRule.visible && hasStaffPerm("kyc.pan_unmask", "view", state.isAdmin || ["BM", "CPA", "COO", "CEO", "ADMIN"].includes(state.profile?.role));
  $("detailLeadSubtitle").textContent = `${lead.customerName} · ${maskMobile(lead.mobile)} · ${lead.branchName}`;

  $("detailInfoGrid").innerHTML = `
    <div><strong>Customer Name:</strong><br>${esc(lead.customerName)}</div>
    <div><strong>Mobile Number:</strong><br>${maskMobile(lead.mobile)}</div>
    <div>
      <strong>PAN Number:</strong><br>
      <div style="display:flex;align-items:center;gap:8px;margin-top:2px;">
        <span id="detailPanDisplay" style="font-family:monospace;font-weight:700;">${maskPan(lead.panNumber)}</span>
        ${lead.panNumber ? `<button id="btnTogglePan" type="button" class="btn btn-outline btn-sm">${canUnmaskPan ? "Reveal PAN" : "Restricted"}</button>` : ""}
      </div>
    </div>
    <div><strong>Requested Amount:</strong><br><strong style="color:var(--brand-purple);font-size:15px;">${fmtInr(lead.loanAmount)}</strong></div>
    <div><strong>Sanctioned / Disbursed:</strong><br>Sanc: <strong>${fmtInr(lead.sanctionedAmount || 0)}</strong> · Disb: <strong>${fmtInr(lead.disbursedAmount || 0)}</strong></div>
    <div><strong>Product:</strong><br>${esc(lead.product)} (${esc(lead.productCode || "")})</div>
    <div><strong>Branch / Geography:</strong><br>${esc(lead.branchName)} / ${esc(lead.area)} (${esc(lead.district || lead.city)}, ${esc(lead.state)})</div>
    <div><strong>Address &amp; PIN:</strong><br>${esc(lead.addressLine)}, PIN ${esc(lead.pinCode)}</div>
    <div><strong>Assigned Officer:</strong><br>${esc(lead.ownerName)}</div>
  `;

  if ($("btnTogglePan")) {
    let panRevealed = false;
    $("btnTogglePan").addEventListener("click", () => {
      if (!canUnmaskPan) {
        return toast("Access Restricted: PAN reveal requires kyc.pan_unmask privilege.");
      }
      panRevealed = !panRevealed;
      $("detailPanDisplay").textContent = panRevealed ? esc(lead.panNumber) : maskPan(lead.panNumber);
      $("btnTogglePan").textContent = panRevealed ? "Hide PAN" : "Reveal PAN";
    });
  }

  $("detailNewStatus").value = normStatus;
  if ($("detailSanctionedAmt")) $("detailSanctionedAmt").value = Number(lead.sanctionedAmount || 0) || "";
  if ($("detailDisbursedAmt")) $("detailDisbursedAmt").value = Number(lead.disbursedAmount || 0) || "";
  $("detailStatusRemark").value = "";

  if ($("editCustName")) $("editCustName").value = lead.customerName || "";
  if ($("editMobile")) $("editMobile").value = lead.mobile || "";
  if ($("editLoanAmt")) $("editLoanAmt").value = lead.loanAmount || 500000;
  if ($("editArea")) $("editArea").value = lead.area || "";
  if ($("editPinCode")) $("editPinCode").value = lead.pinCode || "";
  if ($("editAddress")) $("editAddress").value = lead.addressLine || "";

  applyUiFieldRules();

  if (detailDocsUnsub) detailDocsUnsub();
  const leadRef = doc(db, "leads", leadId);
  detailDocsUnsub = onSnapshot(collection(leadRef, "documents"), (snap) => {
    state.selectedLeadDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderLeadDetailDocs();
  });

  if (detailHistoryUnsub) detailHistoryUnsub();
  detailHistoryUnsub = onSnapshot(collection(leadRef, "history"), (snap) => {
    const history = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderLeadDetailHistory(history);
  });

  $("leadDetailBackdrop")?.classList.add("open");
}

$("btnCloseDetailModal")?.addEventListener("click", () => {
  if (detailDocsUnsub) { detailDocsUnsub(); detailDocsUnsub = null; }
  if (detailHistoryUnsub) { detailHistoryUnsub(); detailHistoryUnsub = null; }
  $("leadDetailBackdrop")?.classList.remove("open");
});

let pendingRejectDocId = null;
function openKycRejectModal(docId) {
  pendingRejectDocId = docId;
  const presets = state.masterOptions.filter((o) => (o.optionType || o.category) === "REJECTION_REASON");
  const presetEl = $("kycRejectPreset");
  if (presetEl) {
    presetEl.innerHTML = `<option value="">Custom reason...</option>` +
      (presets.length
        ? presets.map((p) => `<option value="${esc(p.label)}">${esc(p.label)}</option>`).join("")
        : `<option value="Blurry or unreadable document">Blurry or unreadable document</option><option value="PAN/Name mismatch with applicant">PAN/Name mismatch with applicant</option><option value="Expired address proof">Expired address proof</option>`);
  }
  if ($("kycRejectRemark")) $("kycRejectRemark").value = "";
  $("kycRejectBackdrop")?.classList.add("open");
}

$("kycRejectPreset")?.addEventListener("change", (e) => {
  if (e.target.value && $("kycRejectRemark")) $("kycRejectRemark").value = e.target.value;
});
$("btnCancelKycReject")?.addEventListener("click", () => $("kycRejectBackdrop")?.classList.remove("open"));
$("btnConfirmKycReject")?.addEventListener("click", async () => {
  const reason = $("kycRejectRemark")?.value.trim();
  if (!reason || reason.length < 3) return toast("Enter a rejection reason (min 3 chars).");
  if (pendingRejectDocId) {
    await updateDocVerification(pendingRejectDocId, "REJECTED", reason);
  }
  pendingRejectDocId = null;
  $("kycRejectBackdrop")?.classList.remove("open");
});

function renderLeadDetailDocs() {
  const container = $("detailDocsGrid");
  const noDocsMsg = $("detailNoDocsMsg");
  const docs = state.selectedLeadDocs;
  const canReview = hasStaffPerm("kyc.review", "approve", state.isAdmin || ["BM", "CPA", "COO", "CEO", "ADMIN"].includes(state.profile?.role));

  if (!docs.length) {
    container.innerHTML = "";
    noDocsMsg?.classList.remove("hidden");
    return;
  }
  noDocsMsg?.classList.add("hidden");

  container.innerHTML = docs.map((d) => `
    <div class="doc-preview-item">
      <img src="${d.previewBase64}" alt="${esc(d.docType)}" class="viewable-img" data-src="${d.previewBase64}" data-title="${esc(d.docType.replace(/_/g, " "))}" />
      <div class="doc-preview-tag">${esc(d.docType.replace(/_/g, " "))}</div>
      <span class="badge ${esc(d.verificationStatus)}" style="font-size:10px;margin-top:4px;">${esc(d.verificationStatus)}</span>
      ${canReview && d.verificationStatus === "PENDING" ? `
        <div style="margin-top:6px;display:flex;gap:4px;justify-content:center;">
          <button class="btn btn-success btn-sm btn-verify-doc" data-id="${esc(d.id)}" type="button">Approve</button>
          <button class="btn btn-danger btn-sm btn-reject-doc" data-id="${esc(d.id)}" type="button">Reject</button>
        </div>
      ` : ""}
    </div>
  `).join("");

  container.querySelectorAll(".viewable-img").forEach((img) => {
    img.addEventListener("click", () => {
      $("viewerImage").src = img.dataset.src;
      $("viewerCaption").textContent = img.dataset.title;
      $("imageViewerBackdrop")?.classList.add("open");
    });
  });

  container.querySelectorAll(".btn-verify-doc").forEach((b) => {
    b.addEventListener("click", () => updateDocVerification(b.dataset.id, "VERIFIED"));
  });
  container.querySelectorAll(".btn-reject-doc").forEach((b) => {
    b.addEventListener("click", () => openKycRejectModal(b.dataset.id));
  });
}

async function updateDocVerification(docId, newStatus, reason = "") {
  if (!state.selectedLead) return;
  try {
    await updateDoc(doc(db, "leads", state.selectedLead.id, "documents", docId), {
      verificationStatus: newStatus,
      rejectionReason: reason,
      reviewedBy: state.profile.name,
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(collection(db, "leads", state.selectedLead.id, "history")), {
      ownerId: state.selectedLead.ownerId,
      type: "KYC_REVIEW",
      status: normalizeLeadStatus(state.selectedLead.status),
      remark: `KYC Document marked as ${newStatus}${reason ? ": " + reason : ""}`,
      followUpDateLabel: "",
      followUpType: "",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });
    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Marked KYC document ${docId} on lead ${state.selectedLead.leadNumber} as ${newStatus}${reason ? `: ${reason}` : ""}`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "KYC",
      action: `KYC_${newStatus}`,
      targetType: "LEAD_DOCUMENT",
      targetId: `${state.selectedLead.id}/${docId}`
    }).catch(() => {});
    toast(`Document marked as ${newStatus}`);
  } catch (e) {
    toast(formatFirebaseError(e, "Failed to update document."));
  }
}

$("btnDetailAddDoc")?.addEventListener("click", () => $("detailCameraInput")?.click());
$("detailCameraInput")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.selectedLead) return;
  try {
    toast("Compressing photo...");
    const result = await compressImageToJPEG(file);
    await setDoc(doc(collection(db, "leads", state.selectedLead.id, "documents")), {
      ownerId: state.selectedLead.ownerId,
      docType: "LIVE_BUSINESS_PHOTO",
      fileName: result.fileName,
      mimeType: "image/jpeg",
      sizeBytes: result.sizeBytes,
      localPath: `web_upload/${result.fileName}`,
      storagePath: `leads/${state.selectedLead.id}/documents/${Date.now()}_${result.fileName}`,
      checksumSha256: "web_sha256_client_compressed",
      previewBase64: result.base64,
      verificationStatus: "PENDING",
      rejectionReason: "",
      reviewedBy: "",
      consentVerified: true,
      captureSource: "CAMERA_ONLY",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    toast("New document photo uploaded!");
  } catch (err) {
    toast("Error adding photo: " + err.message);
  }
  e.target.value = "";
});

function renderLeadDetailHistory(history) {
  const timeline = $("detailHistoryTimeline");
  if (!timeline) return;
  timeline.innerHTML = history.map((h) => `
    <div style="border-bottom:1px solid var(--border);padding:8px 0;">
      <div style="display:flex;justify-content:space-between;font-weight:700;">
        <span style="color:var(--brand-purple);">${esc(h.type)} · ${esc(formatLeadStatusLabel(h.status))}</span>
        <small style="color:var(--text-muted);">${fmtTs(h.createdAt)}</small>
      </div>
      <div style="margin-top:2px;">${esc(h.remark)}</div>
      <small style="color:var(--text-muted);">By: ${esc(h.actorName)}</small>
    </div>
  `).join("") || `<p class="empty-state">No audit history records found.</p>`;
}

$("btnUpdateLeadStatus")?.addEventListener("click", async () => {
  if (!state.selectedLead) return;
  const newStatus = normalizeLeadStatus($("detailNewStatus").value);
  const sanctionedAmount = Math.max(0, Math.round(Number($("detailSanctionedAmt")?.value || 0)));
  const disbursedAmount = Math.max(0, Math.round(Number($("detailDisbursedAmt")?.value || 0)));
  const remark = $("detailStatusRemark").value.trim();
  if (!remark) return toast("Please enter an audit remark.");
  try {
    const leadRef = doc(db, "leads", state.selectedLead.id);
    const transition = computeLeadMediaTransitionUpdates({
      previousLead: state.selectedLead,
      nextStatus: newStatus,
      reason: remark,
      actorUid: state.user.uid,
      actorName: state.profile.name,
      retentionSettings: state.mediaRetentionSettings
    });
    const updatePayload = {
      status: newStatus,
      sanctionedAmount,
      disbursedAmount,
      lastRemark: remark,
      ...transition.fields,
      updatedAt: serverTimestamp()
    };
    if (disbursedAmount > 0 && !state.selectedLead.disbursedAt) {
      updatePayload.disbursedAt = serverTimestamp();
    }
    await updateDoc(leadRef, updatePayload);
    await setDoc(doc(collection(leadRef, "history")), {
      ownerId: state.selectedLead.ownerId,
      type: "STATUS_CHANGE",
      status: newStatus,
      remark: `${remark}${disbursedAmount > 0 ? ` (Disbursed: ${fmtInr(disbursedAmount)})` : ""}${transition.transition === "REJECTED" ? ` [Retention op: ${transition.fields.operationId}]` : ""}`.slice(0, 400),
      followUpDateLabel: "",
      followUpType: "",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });
    if (transition.transition === "REOPENED_FROM_REJECTED") {
      await setDoc(doc(collection(leadRef, "history")), {
        ownerId: state.selectedLead.ownerId,
        type: "MEDIA_RETENTION_CANCELLED",
        status: newStatus,
        remark: `Pending media deletion cancelled (${transition.fields.cancelledOperationId || "no prior opId"}) because lead was reopened to ${newStatus}.`.slice(0, 400),
        followUpDateLabel: "",
        followUpType: "",
        actorName: state.profile.name,
        actorId: state.user.uid,
        createdAt: serverTimestamp()
      }).catch(() => {});
    }
    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Updated lead ${state.selectedLead.leadNumber} status to ${newStatus}${disbursedAmount > 0 ? ` (Disbursed ${fmtInr(disbursedAmount)})` : ""} — ${remark}`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "LEAD",
      action: transition.transition === "REOPENED_FROM_REJECTED" ? "LEAD_REOPENED_RETENTION_CANCELLED" : "LEAD_STATUS_UPDATED",
      targetType: "LEAD",
      targetId: state.selectedLead.id
    }).catch(() => {});
    const label = formatLeadStatusLabel(newStatus);
    toast(`Lead updated to ${label}`);
    $("detailLeadBadge").textContent = label;
    $("detailLeadBadge").className = `badge ${newStatus}`;
  } catch (err) {
    toast(formatFirebaseError(err, "Status update failed."));
  }
});

$("btnSaveLeadEdit")?.addEventListener("click", async () => {
  if (!state.selectedLead) return;
  const customerName = $("editCustName").value.trim();
  const mobile = $("editMobile").value.trim();
  const loanAmount = Math.round(Number($("editLoanAmt").value || 0));
  const area = $("editArea").value.trim();
  const pinCode = $("editPinCode").value.trim();
  const addressLine = $("editAddress").value.trim();

  if (customerName.length < 2) return toast("Customer name must be at least 2 characters.");
  if (!/^[0-9]{10}$/.test(mobile)) return toast("Mobile must be 10 digits.");
  if (loanAmount < 10000) return toast("Minimum loan amount is ₹10,000.");
  if (!/^[0-9]{6}$/.test(pinCode)) return toast("PIN Code must be 6 digits.");

  try {
    const normStatus = normalizeLeadStatus(state.selectedLead.status);
    const leadRef = doc(db, "leads", state.selectedLead.id);
    await updateDoc(leadRef, {
      status: normStatus,
      customerName,
      mobile,
      loanAmount,
      area: area || state.selectedLead.area,
      pinCode,
      addressLine: addressLine || state.selectedLead.addressLine,
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(collection(leadRef, "history")), {
      ownerId: state.selectedLead.ownerId,
      type: "FOLLOW_UP",
      status: normStatus,
      remark: `Updated lead fields (${customerName}, ${fmtInr(loanAmount)}, PIN ${pinCode})`,
      followUpDateLabel: "",
      followUpType: "FIELD_EDIT",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });
    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Edited lead ${state.selectedLead.leadNumber} fields (${customerName}, ${fmtInr(loanAmount)}, PIN ${pinCode})`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "LEAD",
      action: "LEAD_EDITED",
      targetType: "LEAD",
      targetId: state.selectedLead.id
    }).catch(() => {});
    toast("Lead details updated!");
  } catch (err) {
    toast(formatFirebaseError(err, "Failed to update lead fields."));
  }
});

$("btnExecuteReassign")?.addEventListener("click", async () => {
  if (!state.selectedLead) return;
  const officerName = $("reassignOfficerName").value.trim();
  const officerId = $("reassignOfficerId").value.trim();
  if (!officerName || !officerId) return toast("Enter new officer name and UID.");
  try {
    const normStatus = normalizeLeadStatus(state.selectedLead.status);
    const leadRef = doc(db, "leads", state.selectedLead.id);
    await updateDoc(leadRef, { ownerId: officerId, ownerName: officerName, status: normStatus, updatedAt: serverTimestamp() });
    await setDoc(doc(collection(leadRef, "history")), {
      ownerId: officerId,
      type: "REASSIGNED",
      status: normStatus,
      remark: `Lead reassigned from ${state.selectedLead.ownerName} to ${officerName} by ${state.profile.name}`,
      followUpDateLabel: "",
      followUpType: "",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });
    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Reassigned lead ${state.selectedLead.leadNumber} from ${state.selectedLead.ownerName} to ${officerName}`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "LEAD",
      action: "LEAD_REASSIGNED",
      targetType: "LEAD",
      targetId: state.selectedLead.id
    }).catch(() => {});
    toast(`Lead reassigned to ${officerName}`);
  } catch (e) {
    toast(formatFirebaseError(e, "Reassignment failed."));
  }
});

$("btnCloseImageViewer")?.addEventListener("click", () => $("imageViewerBackdrop")?.classList.remove("open"));
$("imageViewerBackdrop")?.addEventListener("click", (e) => {
  if (e.target.id === "imageViewerBackdrop") $("imageViewerBackdrop")?.classList.remove("open");
});

// ==================== KYC DESK ====================
function renderKycDesk() {
  const grid = $("kycGalleryGrid");
  if (!grid) return;
  const filter = $("kycFilterStatus")?.value || "ALL";
  const rows = state.leads.filter((l) => {
    const norm = normalizeLeadStatus(l.status);
    if (filter === "PENDING") return norm === "OPEN" || norm === "PENDING";
    if (filter === "VERIFIED") return norm === "APPROVED";
    if (filter === "REJECTED") return norm === "REJECTED";
    return true;
  });

  grid.innerHTML = rows.slice(0, 24).map((l) => {
    const norm = normalizeLeadStatus(l.status);
    return `
    <div class="panel-card" style="margin-bottom:0;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>${esc(l.leadNumber)}</strong>
        <span class="badge ${esc(norm)}">${esc(formatLeadStatusLabel(l.status))}</span>
      </div>
      <div style="margin-top:8px;font-size:13px;">
        <strong>${esc(l.customerName)}</strong><br>
        <small style="color:var(--text-muted);">${maskMobile(l.mobile)} · ${esc(l.branchName)}</small><br>
        <small style="color:var(--brand-purple);font-weight:700;">${fmtInr(l.loanAmount)}</small>
      </div>
      <button class="btn btn-primary btn-sm btn-view-lead" data-id="${esc(l.id)}" style="width:100%;margin-top:12px;">Open KYC Documents</button>
    </div>`;
  }).join("") || `<p class="empty-state" style="grid-column:1/-1;">No matching leads for KYC filter.</p>`;

  grid.querySelectorAll(".btn-view-lead").forEach((btn) => {
    btn.addEventListener("click", () => openLeadDetail(btn.dataset.id));
  });
}
$("kycFilterStatus")?.addEventListener("change", renderKycDesk);

// ==================== COMPLETE TASK MANAGEMENT (/tasks) ====================
function renderTasksSection() {
  const tasks = state.tasks || [];
  const normSt = (t) => t.status || (t.completed ? "COMPLETED" : "OPEN");

  const activeCnt = tasks.filter((t) => normSt(t) !== "COMPLETED").length;
  const doneCnt = tasks.filter((t) => normSt(t) === "COMPLETED").length;
  const ovCnt = tasks.filter((t) => isTaskOverdue(t)).length;

  if ($("kpiTasksTotal")) $("kpiTasksTotal").textContent = String(tasks.length);
  if ($("kpiTasksActive")) $("kpiTasksActive").textContent = String(activeCnt);
  if ($("kpiTasksDone")) $("kpiTasksDone").textContent = String(doneCnt);
  if ($("kpiTasksOverdue")) $("kpiTasksOverdue").textContent = String(ovCnt);

  const q = ($("taskSearch")?.value || "").trim().toLowerCase();
  const stFilter = $("taskStatusFilter")?.value || "ALL";
  const prFilter = $("taskPriorityFilter")?.value || "ALL";
  const empFilter = $("taskEmpFilter")?.value || "ALL";
  const brFilter = $("taskBranchFilter")?.value || "ALL";

  const filtered = tasks.filter((t) => {
    const st = normSt(t);
    const pri = t.priority || "MEDIUM";
    const okSt = stFilter === "ALL" || (stFilter === "OVERDUE" ? isTaskOverdue(t) : st === stFilter);
    const okPr = prFilter === "ALL" || pri === prFilter;
    const okEmp = empFilter === "ALL" || t.ownerId === empFilter;
    const okBr = brFilter === "ALL" || t.branchId === brFilter;
    const okQ = !q ||
      (t.title || "").toLowerCase().includes(q) ||
      (t.description || "").toLowerCase().includes(q) ||
      (t.ownerName || "").toLowerCase().includes(q) ||
      (t.branchName || "").toLowerCase().includes(q);
    return okSt && okPr && okEmp && okBr && okQ;
  });

  const tbody = $("tasksTableBody");
  if (!tbody) return;
  tbody.innerHTML = filtered.map((t) => {
    const st = normSt(t);
    const pri = t.priority || "MEDIUM";
    const ov = isTaskOverdue(t);
    return `
      <tr style="${ov ? "background:#FFF5F5;" : ""}">
        <td>
          <strong>${esc(t.title)}</strong>
          ${ov ? ` <span class="badge OVERDUE">OVERDUE</span>` : ""}
          ${t.description ? `<br><small style="color:var(--text-muted);">${esc(t.description).slice(0, 80)}</small>` : ""}
        </td>
        <td>${esc(t.ownerName || t.ownerId)}<br><small style="color:var(--text-muted);">${esc(t.branchName || "—")}</small></td>
        <td><span class="badge INFO">${esc(t.taskType || "GENERAL")}</span></td>
        <td><span class="badge ${esc(pri)}">${esc(pri)}</span></td>
        <td>${esc(t.dueLabel || fmtTs(t.dueAt))}</td>
        <td><span class="badge ${esc(st)}">${esc(st)}</span></td>
        <td style="white-space:nowrap;">
          <button class="btn btn-primary btn-sm btn-manage-task" data-id="${esc(t.id)}">Manage</button>
          ${st !== "COMPLETED" ? `<button class="btn btn-success btn-sm btn-done-task" data-id="${esc(t.id)}">Complete</button>` : ""}
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="7" class="empty-state">No tasks matching current filters.</td></tr>`;

  tbody.querySelectorAll(".btn-manage-task").forEach((b) => {
    b.addEventListener("click", () => {
      const t = tasks.find((x) => x.id === b.dataset.id);
      if (t) openTaskModal(t);
    });
  });
  tbody.querySelectorAll(".btn-done-task").forEach((b) => {
    b.addEventListener("click", async () => {
      const t = tasks.find((x) => x.id === b.dataset.id);
      if (!t) return;
      try {
        await updateDoc(doc(db, "tasks", t.id), {
          status: "COMPLETED",
          completed: true,
          updatedAt: serverTimestamp()
        });
        await setDoc(doc(collection(db, "tasks", t.id, "history")), {
          actorId: state.user.uid,
          actorName: state.profile.name,
          action: "COMPLETED",
          status: "COMPLETED",
          remark: "Marked Completed from Staff Web Task List",
          createdAt: serverTimestamp()
        });
        await recordAuditLog(db, {
          userId: state.user.uid,
          actionDescription: `Completed task "${t.title}"`,
          actorName: state.profile.name,
          portal: "STAFF_WEB",
          category: "TASK",
          action: "TASK_COMPLETED",
          targetType: "TASK",
          targetId: t.id
        }).catch(() => {});
        toast("Task marked as Completed.");
      } catch (err) {
        toast(formatFirebaseError(err, "Unable to complete task."));
      }
    });
  });
}

["taskSearch", "taskStatusFilter", "taskPriorityFilter", "taskEmpFilter", "taskBranchFilter"].forEach((id) => {
  $(id)?.addEventListener("input", renderTasksSection);
  $(id)?.addEventListener("change", renderTasksSection);
});

function openTaskModal(existing = null) {
  state.editingTask = existing;
  const isEdit = Boolean(existing);
  const canAssign = hasStaffPerm("tasks.assign", "assign", state.isAdmin || ["BM", "CPA", "COO", "CEO", "ADMIN"].includes(state.profile?.role));
  const assignFieldRule = getFieldRule("tasks.assignSection");

  $("taskModalTitle").textContent = isEdit ? `Manage Task — ${existing.title}` : "Create New Operational Task";
  $("tkTitle").value = existing?.title || "";
  $("tkDesc").value = existing?.description || "";
  populateTeamSelectors();
  if ($("tkOwnerSelect")) {
    $("tkOwnerSelect").value = existing?.ownerId || state.user.uid;
    $("tkOwnerSelect").disabled = !(canAssign && assignFieldRule.editable);
  }
  if ($("wrapTaskAssign")) {
    $("wrapTaskAssign").classList.toggle("hidden", !assignFieldRule.visible);
  }
  $("tkType").value = existing?.taskType || "CALL";
  $("tkPriority").value = existing?.priority || "MEDIUM";
  $("tkStatus").value = existing?.status || (existing?.completed ? "COMPLETED" : "OPEN");
  const defaultDate = existing?.dueAt?.toDate
    ? existing.dueAt.toDate().toISOString().slice(0, 10)
    : new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  $("tkDueDate").value = defaultDate;
  if ($("tkLeadSelect")) $("tkLeadSelect").value = existing?.leadId || "";
  $("tkNote").value = "";
  $("tkErr")?.classList.add("hidden");

  if (taskHistoryUnsub) { taskHistoryUnsub(); taskHistoryUnsub = null; }
  if (isEdit) {
    $("taskHistorySection")?.classList.remove("hidden");
    taskHistoryUnsub = onSnapshot(collection(db, "tasks", existing.id, "history"), (snap) => {
      const items = snap.docs.map((d) => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      $("taskHistoryList").innerHTML = items.map((h) => `
        <div style="padding:7px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;">
          <strong>${esc(h.action)}</strong> · ${esc(h.status || "")} — ${esc(h.remark || "")}<br>
          <small style="color:var(--text-muted);">${esc(h.actorName)} · ${fmtTs(h.createdAt)}</small>
        </div>
      `).join("") || `<small style="color:var(--text-muted);">No history recorded yet.</small>`;
    });
  } else {
    $("taskHistorySection")?.classList.add("hidden");
  }

  $("taskModalBackdrop")?.classList.add("open");
}

$("btnNewTask")?.addEventListener("click", () => openTaskModal(null));
$("btnCloseTaskModal")?.addEventListener("click", () => {
  if (taskHistoryUnsub) { taskHistoryUnsub(); taskHistoryUnsub = null; }
  $("taskModalBackdrop")?.classList.remove("open");
});
$("btnCancelTaskModal")?.addEventListener("click", () => {
  if (taskHistoryUnsub) { taskHistoryUnsub(); taskHistoryUnsub = null; }
  $("taskModalBackdrop")?.classList.remove("open");
});

$("btnSaveTask")?.addEventListener("click", async () => {
  const errBox = $("tkErr");
  const btn = $("btnSaveTask");
  errBox?.classList.add("hidden");

  const title = $("tkTitle").value.trim();
  const description = $("tkDesc").value.trim();
  const selectedOwnerId = $("tkOwnerSelect")?.value || state.user.uid;
  const ownerObj = state.teamUsers.find((u) => u.userId === selectedOwnerId) || state.profile;
  const taskType = $("tkType").value || "GENERAL";
  const priority = $("tkPriority").value || "MEDIUM";
  const status = $("tkStatus").value || "OPEN";
  const dueDateStr = $("tkDueDate").value;
  const leadId = $("tkLeadSelect")?.value || "";
  const leadObj = state.leads.find((l) => l.id === leadId);
  const note = $("tkNote").value.trim() || (state.editingTask ? "Updated task details" : "Created task");

  if (title.length < 2 || !dueDateStr) {
    errBox.textContent = "Task title and due date are required.";
    errBox.classList.remove("hidden");
    return;
  }

  const dueDate = new Date(`${dueDateStr}T17:30:00`);
  const dueLabel = dueDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const payload = {
    ownerId: ownerObj.userId || state.user.uid,
    ownerName: ownerObj.name || state.profile.name,
    branchId: ownerObj.branchId || state.profile.branchId || "",
    branchName: ownerObj.branchName || state.profile.branchName || "",
    leadId,
    customerName: leadObj?.customerName || state.editingTask?.customerName || "",
    title,
    description: description.slice(0, 600),
    taskType,
    priority,
    status,
    completed: status === "COMPLETED",
    dueAt: Timestamp.fromDate(dueDate),
    dueLabel,
    updatedAt: serverTimestamp()
  };

  btn.disabled = true;
  btn.textContent = "Saving...";
  try {
    if (state.editingTask) {
      const reassigned = state.editingTask.ownerId !== payload.ownerId;
      await updateDoc(doc(db, "tasks", state.editingTask.id), payload);
      await setDoc(doc(collection(db, "tasks", state.editingTask.id, "history")), {
        actorId: state.user.uid,
        actorName: state.profile.name,
        action: reassigned ? "REASSIGNED" : "UPDATED",
        status,
        remark: `${reassigned ? `Reassigned to ${payload.ownerName}: ` : ""}${note}`.slice(0, 400),
        createdAt: serverTimestamp()
      });
      await recordAuditLog(db, {
        userId: state.user.uid,
        actionDescription: `${reassigned ? `Reassigned task "${title}" to ${payload.ownerName}` : `Updated task "${title}" (${status})`}`,
        actorName: state.profile.name,
        portal: "STAFF_WEB",
        category: "TASK",
        action: reassigned ? "TASK_REASSIGNED" : "TASK_UPDATED",
        targetType: "TASK",
        targetId: state.editingTask.id
      }).catch(() => {});
      toast("Task updated!");
    } else {
      const ref = doc(collection(db, "tasks"));
      await setDoc(ref, {
        ...payload,
        assignedByUid: state.user.uid,
        assignedByName: state.profile.name,
        createdAt: serverTimestamp()
      });
      await setDoc(doc(collection(db, "tasks", ref.id, "history")), {
        actorId: state.user.uid,
        actorName: state.profile.name,
        action: "CREATED",
        status,
        remark: `Assigned to ${payload.ownerName} (${priority}) — ${note}`.slice(0, 400),
        createdAt: serverTimestamp()
      });
      await recordAuditLog(db, {
        userId: state.user.uid,
        actionDescription: `Created task "${title}" assigned to ${payload.ownerName} (${priority})`,
        actorName: state.profile.name,
        portal: "STAFF_WEB",
        category: "TASK",
        action: "TASK_CREATED",
        targetType: "TASK",
        targetId: ref.id
      }).catch(() => {});
      toast(`Task created for ${payload.ownerName}!`);
    }
    if (taskHistoryUnsub) { taskHistoryUnsub(); taskHistoryUnsub = null; }
    $("taskModalBackdrop")?.classList.remove("open");
  } catch (err) {
    errBox.textContent = formatFirebaseError(err, "Failed to save task.");
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save Task";
  }
});

// ==================== CALCULATORS & CUSTOMER SITE VISITS ====================
let lastCalcResult = { emi: 34420, rate: 14.5, tenure: 36, foir: 50 };

$("btnComputeEmi")?.addEventListener("click", () => {
  const p = Number($("calcLoanAmt").value || 0);
  const annualRate = Number($("calcRate").value || 0);
  const r = annualRate / 12 / 100;
  const n = Number($("calcTenure").value || 0);
  if (p <= 0 || r <= 0 || n <= 0) {
    $("calcEmiResult").textContent = "Enter positive numeric loan amount, rate, and tenure.";
    return;
  }
  const emi = (p * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  const totalPayment = emi * n;
  const totalInterest = totalPayment - p;
  lastCalcResult.emi = Math.round(emi);
  lastCalcResult.rate = annualRate;
  lastCalcResult.tenure = n;
  $("calcEmiResult").innerHTML = `
    Monthly EMI: <strong>${fmtInr(Math.round(emi))}</strong><br>
    Total Interest: <strong>${fmtInr(Math.round(totalInterest))}</strong><br>
    Total Payment: <strong>${fmtInr(Math.round(totalPayment))}</strong>
  `;
});

$("btnComputeFoir")?.addEventListener("click", () => {
  const inc = Number($("calcIncome").value || 0);
  const ob = Number($("calcObligations").value || 0);
  const foirPct = Number($("calcFoir").value || 50);
  const foir = foirPct / 100;
  const maxEmi = (inc * foir) - ob;
  const r = Number($("calcRate")?.value || 14.5) / 12 / 100;
  const n = Number($("calcTenure")?.value || 36);
  const maxEligibleAmt = maxEmi > 0 && r > 0 && n > 0
    ? maxEmi * (Math.pow(1 + r, n) - 1) / (r * Math.pow(1 + r, n))
    : 0;
  lastCalcResult.foir = foirPct;
  $("calcFoirResult").innerHTML = maxEmi > 0
    ? `Max Eligible EMI: <strong>${fmtInr(Math.round(maxEmi))} / mo</strong><br>Est. Max Loan: <strong>${fmtInr(Math.round(maxEligibleAmt))}</strong><br>FOIR Limit: <strong>${Math.round(foirPct)}%</strong>`
    : `Obligations exceed specified FOIR limit!`;
});

$("btnAttachCalcToLead")?.addEventListener("click", async () => {
  const leadId = $("calcAttachLeadSelect")?.value;
  if (!leadId) return toast("Select a lead to attach this EMI estimate.");
  const lead = state.leads.find((l) => l.id === leadId);
  if (!lead) return;
  try {
    const normStatus = normalizeLeadStatus(lead.status);
    await updateDoc(doc(db, "leads", leadId), {
      status: normStatus,
      attachedEmiAmount: lastCalcResult.emi,
      attachedInterestRate: lastCalcResult.rate,
      attachedTenureMonths: lastCalcResult.tenure,
      attachedFoirPercent: lastCalcResult.foir,
      updatedAt: serverTimestamp()
    });
    await setDoc(doc(collection(db, "leads", leadId, "history")), {
      ownerId: lead.ownerId,
      type: "CALCULATOR_ATTACHED",
      status: normStatus,
      remark: `Attached EMI estimate ${fmtInr(lastCalcResult.emi)}/mo @ ${lastCalcResult.rate}% for ${lastCalcResult.tenure}m`,
      followUpDateLabel: "",
      followUpType: "",
      actorName: state.profile.name,
      actorId: state.user.uid,
      createdAt: serverTimestamp()
    });
    toast(`EMI estimate attached to ${lead.leadNumber}!`);
  } catch (err) {
    toast(formatFirebaseError(err, "Failed to attach calculation."));
  }
});

async function readBrowserGps(fallbackLat = 19.1136, fallbackLng = 72.8697) {
  if (!("geolocation" in navigator)) return { lat: fallbackLat, lng: fallbackLng, acc: 50, simulated: true };
  try {
    const pos = await new Promise((res, rej) => {
      navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 8000 });
    });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy), simulated: false };
  } catch (_) {
    return { lat: fallbackLat, lng: fallbackLng, acc: 50, simulated: true };
  }
}

$("btnLogSiteVisit")?.addEventListener("click", async () => {
  if (!state.user) return;
  const leadId = $("visitLeadSelect")?.value;
  const notes = $("visitNotesInput")?.value.trim();
  if (!leadId) return toast("Select a customer lead for the site visit.");
  if (!notes || notes.length < 3) return toast("Enter site visit inspection notes (min 3 chars).");
  const lead = state.leads.find((l) => l.id === leadId);
  if (!lead) return;

  const btn = $("btnLogSiteVisit");
  btn.disabled = true;
  btn.textContent = "Logging GPS...";
  const gps = await readBrowserGps();
  try {
    const visitId = `visit_${state.user.uid}_${Date.now()}`;
    await setDoc(doc(db, "site_visits", visitId), {
      ownerId: state.user.uid,
      ownerName: state.profile.name,
      leadId: lead.id,
      leadNumber: lead.leadNumber,
      customerName: lead.customerName,
      branchName: state.profile.branchName,
      latitude: gps.lat,
      longitude: gps.lng,
      accuracyMeters: gps.acc,
      notes,
      checkedInAt: serverTimestamp()
    });
    await recordAuditLog(db, {
      userId: state.user.uid,
      actionDescription: `Logged GPS site visit on lead ${lead.leadNumber} (${lead.customerName})`,
      actorName: state.profile.name,
      portal: "STAFF_WEB",
      category: "SITE_VISIT",
      action: "SITE_VISIT_LOGGED",
      targetType: "SITE_VISIT",
      targetId: visitId
    }).catch(() => {});
    if ($("visitNotesInput")) $("visitNotesInput").value = "";
    toast(`Site visit logged for ${lead.leadNumber}!`);
  } catch (err) {
    toast(formatFirebaseError(err, "Failed to log site visit."));
  } finally {
    btn.disabled = false;
    btn.textContent = "Log Site Visit (GPS)";
  }
});

function renderSiteVisits() {
  const visitBody = $("siteVisitsTableBody");
  if (!visitBody) return;
  visitBody.innerHTML = state.visits.map((v) => `
    <tr>
      <td><strong>${esc(v.leadNumber)}</strong><br><small>${esc(v.customerName)}</small></td>
      <td>${Number(v.latitude || 0).toFixed(4)}, ${Number(v.longitude || 0).toFixed(4)}</td>
      <td>${esc(v.notes)}</td>
      <td>${fmtTs(v.checkedInAt)}</td>
    </tr>
  `).join("") || `<tr><td colspan="4" class="empty-state">No customer site visits logged yet.</td></tr>`;
}

// ==================== ALERTS, OVERDUE TASKS & FOLLOW-UPS ====================
function renderAlertsSection() {
  const el = $("alertsListContainer");
  if (!el) return;
  const nowMs = Date.now();
  const overdueLeads = state.leads.filter((l) => {
    const fMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    const normSt = normalizeLeadStatus(l.status);
    return fMs > 0 && fMs < nowMs && normSt !== "APPROVED" && normSt !== "REJECTED";
  });
  const overdueTasks = state.tasks.filter((t) => isTaskOverdue(t));

  el.innerHTML = `
    ${overdueTasks.length ? `
      <div class="warn-banner" style="margin-top:0;margin-bottom:10px;">
        <strong>${overdueTasks.length} Overdue Task(s):</strong>
        ${overdueTasks.slice(0, 5).map((t) => `${esc(t.title)} (Due ${esc(t.dueLabel)})`).join(" · ")}
      </div>
    ` : ""}
    ${overdueLeads.length ? `
      <div class="warn-banner" style="margin-top:0;margin-bottom:14px;">
        <strong>${overdueLeads.length} Overdue Lead Follow-up(s)</strong> require immediate customer action.
      </div>
    ` : ""}
    ${state.alerts.map((a) => `
      <div class="panel-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;${a.read ? "opacity:0.75;" : "border-left:4px solid var(--brand-orange);"}">
        <div>
          <strong>${esc(a.title || "System Alert")}</strong> ${a.leadNumber ? `<span class="badge INFO">${esc(a.leadNumber)}</span>` : ""}
          <div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">${esc(a.message)}</div>
          <small style="color:var(--text-muted);">${fmtTs(a.createdAt)}</small>
        </div>
        ${!a.read ? `<button class="btn btn-outline btn-sm btn-mark-alert-read" data-id="${esc(a.id)}">Mark Read</button>` : `<span class="badge">READ</span>`}
      </div>
    `).join("") || (overdueLeads.length || overdueTasks.length ? "" : `<div class="empty-state">All caught up — no unread alerts, overdue tasks, or overdue follow-ups.</div>`)}
  `;

  el.querySelectorAll(".btn-mark-alert-read").forEach((b) => {
    b.addEventListener("click", async () => {
      await updateDoc(doc(db, "alerts", b.dataset.id), { read: true }).catch(() => {});
    });
  });
}

// ==================== PROFILE, PASSWORD MANAGEMENT & WEBAUTHN AUDIT ====================
async function renderProfile() {
  const p = state.profile;
  if (!p) return;
  const webauthn = await getWebAuthnCapability();

  $("profileDetails").innerHTML = `
    <div><span class="kpi-label">Name</span><br><strong>${esc(p.name)}</strong></div>
    <div><span class="kpi-label">Employee ID</span><br><code>${esc(p.employeeId)}</code></div>
    <div><span class="kpi-label">FLMS Login ID</span><br><code>${esc(p.loginId || "Not set")}</code></div>
    <div><span class="kpi-label">Department</span><br>${esc(p.department || "Retail Lending")}</div>
    <div><span class="kpi-label">Role / Scope</span><br><span class="badge ${esc(p.role)}">${esc(p.role)}</span> · ${esc(p.designation)}</div>
    <div><span class="kpi-label">Assigned Branch</span><br>${esc(p.branchName)}</div>
    <div><span class="kpi-label">Monthly Target</span><br>${p.monthlyTarget} Leads · ${fmtInr(p.monthlyVolumeTarget || 5000000)}</div>
    <div><span class="kpi-label">Account Auth Mode</span><br><span class="badge ACTIVE">LOGIN ID + PASSWORD</span></div>
  `;

  const secBox = $("profileSecurityPanel");
  if (!secBox) return;
  secBox.innerHTML = `
    <div class="grid-2">
      <div class="panel-card" style="margin-bottom:0;">
        <h4 style="color:var(--brand-purple-dark);margin-bottom:8px;">Change Password</h4>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div><label class="field-label">Current Password</label><input id="staffCurPw" type="password" class="input" /></div>
          <div><label class="field-label">New Password</label><input id="staffNewPw1" type="password" class="input" placeholder="Min 8 chars, upper, lower, digit, symbol" /></div>
          <div><label class="field-label">Confirm New Password</label><input id="staffNewPw2" type="password" class="input" /></div>
          <button id="btnStaffChangePw" type="button" class="btn btn-primary" style="margin-top:4px;">Reauthenticate &amp; Update Password</button>
        </div>
      </div>
      <div class="panel-card" style="margin-bottom:0;">
        <h4 style="color:var(--brand-purple-dark);margin-bottom:8px;">Device Security &amp; WebAuthn Readiness</h4>
        <div class="${webauthn.supported ? "info-banner" : "warn-banner"}" style="margin-top:0;">
          <strong>Browser Biometric / WebAuthn Audit:</strong><br>${esc(webauthn.reason)}
        </div>
        <div class="info-banner">
          <strong>5-Minute Auto Sign-Out Active:</strong> Idle sessions warn at 4:00 and terminate completely at 5:00 across open tabs.
        </div>
      </div>
    </div>
  `;

  $("btnStaffChangePw")?.addEventListener("click", async () => {
    try {
      await changePasswordWithReauth({
        auth,
        db,
        currentPassword: $("staffCurPw").value,
        newPassword: $("staffNewPw1").value,
        confirmPassword: $("staffNewPw2").value
      });
      toast("Password updated successfully.");
      $("staffCurPw").value = "";
      $("staffNewPw1").value = "";
      $("staffNewPw2").value = "";
    } catch (err) {
      toast(err.message);
    }
  });
}
