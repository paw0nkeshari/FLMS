/*
 * File: admin-app.js
 * Application: FLMS Admin Control Panel
 * Module: Application Bootstrap, Auth Lifecycle, Real-Time Firestore Streams & Session Control
 * Purpose: Initializes shared Firebase project/database (gen-lang-client-0724026716 /
 *          ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270), authenticates strictly
 *          via FLMS Login ID + Password (no Google Sign-In/OTP), enforces mandatory first-login
 *          temporary password rotation & expiry checks, streams live collections (excluding Attendance),
 *          and enforces 5-minute centralized inactivity auto sign-out + mobile keyboard scroll support.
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
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

import {
  FLMS_CONFIG,
  esc,
  normalizeLeadStatus,
  formatFirebaseError
} from "../../shared/flms-config.js";
import { createInactivityController } from "../../shared/flms-session.js";
import {
  signInWithLoginIdPassword,
  evaluateForcedPasswordState,
  completeForcedPasswordChange,
  submitPasswordResetRequest,
  rememberPairedLoginId
} from "../../shared/flms-auth.js";
import { ensureDefaultPermissionsSeeded } from "./permissions.js";
import {
  can,
  renderMasterDashboard,
  renderEmployeesModule,
  renderRolesModule,
  renderPermissionsModule,
  renderLeadsAdminModule,
  renderKycModule,
  renderReportsModule,
  renderAuditModule
} from "./admin-modules.js";
import {
  renderProductsModule,
  renderBranchesModule,
  renderDsaPartnersModule,
  renderSettingsModule,
  renderAdminProfileModule
} from "./admin-config-modules.js";
import {
  renderGeographyModule,
  renderTasksAdminModule
} from "./admin-geo-tasks.js";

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
  el._t = setTimeout(() => { el.style.display = "none"; }, 3600);
};

let modalCleanup = null;
function closeModal() {
  const bd = $("adminModalBackdrop");
  if (bd) bd.classList.remove("open");
  if (modalCleanup) {
    modalCleanup();
    modalCleanup = null;
  }
}

function openModal(title, bodyHtml, onBind) {
  closeModal();
  $("adminModalTitle").textContent = title;
  $("adminModalBody").innerHTML = bodyHtml;
  const bd = $("adminModalBackdrop");
  bd.classList.add("open");
  if (onBind) {
    const cleanup = onBind($("adminModalBody"), closeModal);
    if (typeof cleanup === "function") modalCleanup = cleanup;
  }
}

$("btnCloseAdminModal")?.addEventListener("click", closeModal);
$("adminModalBackdrop")?.addEventListener("click", (e) => {
  if (e.target === $("adminModalBackdrop")) closeModal();
});

// Mobile keyboard overlap guard: smoothly scroll focused inputs inside forms/modals into view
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

const state = {
  user: null,
  profile: null,
  role: "RM",
  isAdmin: false,
  actorName: "Admin",
  section: "dashboard",
  permTab: "role_matrix",
  settingsTab: "policies",
  reportTab: "employee",
  geoTab: "countries",
  selectedPermRole: "RM",
  selectedPermUid: "",
  selectedBranchId: "",
  selectedBranchPermId: "",
  fieldCfgScopeType: "ROLE",
  fieldCfgTargetId: "RM",
  selectedLeadIds: new Set(),
  filters: {},
  leads: [],
  users: [],
  adminsMap: {},
  branches: [],
  areas: [],
  geoCountries: [],
  geoStates: [],
  geoDistricts: [],
  products: [],
  dsas: [],
  masterOptions: [],
  tasks: [],
  visits: [],
  roles: [],
  catalogMap: {},
  rolePermissions: {},
  branchPermissions: {},
  allUserPermissions: {},
  uiFieldConfigs: {},
  myOverrides: {},
  auditLogs: [],
  enterpriseAuditLogs: [],
  authEvents: [],
  passwordResetRequests: [],
  systemSettings: null,
  mediaRetentionSettings: null,
  mediaCleanupRuns: [],
  unsubs: [],
  areaUnsub: null,
  setSection(sec) {
    state.section = sec;
    document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.section === sec));
    $("sidebarNav")?.classList.remove("mobile-open");
    renderCurrentSection();
  },
  selectBranch(branchId) {
    state.selectedBranchId = branchId;
    subscribeAreas(branchId);
  },
  async getIdToken(forceRefresh = true) {
    return auth.currentUser ? auth.currentUser.getIdToken(forceRefresh) : "";
  }
};

function clearStreams() {
  state.unsubs.forEach((u) => u && u());
  state.unsubs = [];
  if (state.areaUnsub) {
    state.areaUnsub();
    state.areaUnsub = null;
  }
}

function clearSensitiveMemory() {
  state.leads = [];
  state.users = [];
  state.adminsMap = {};
  state.branches = [];
  state.areas = [];
  state.geoCountries = [];
  state.geoStates = [];
  state.geoDistricts = [];
  state.products = [];
  state.dsas = [];
  state.masterOptions = [];
  state.tasks = [];
  state.visits = [];
  state.uiFieldConfigs = {};
  state.auditLogs = [];
  state.enterpriseAuditLogs = [];
  state.authEvents = [];
  state.passwordResetRequests = [];
  state.selectedLeadIds.clear();
}

// 5-Minute Centralized Inactivity Timeout Controller
let sessionTicker = null;
const sessionCtrl = createInactivityController({
  portalName: "ADMIN_PANEL",
  onWarning: (secs) => {
    $("sessionWarnSeconds").textContent = String(secs);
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
    closeModal();
    if (auth.currentUser) {
      await logAuthEvent(auth.currentUser.uid, auth.currentUser.email, "SESSION_TIMEOUT", "Auto signed out after 5 minutes of inactivity");
      await signOut(auth).catch(() => {});
    }
    const info = $("authInfo");
    if (info) {
      info.textContent = "Signed out automatically after 5 minutes of inactivity to protect enterprise lending data.";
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

$("btnSessionExtend")?.addEventListener("click", () => sessionCtrl.extendSession());
$("btnSessionSignOutNow")?.addEventListener("click", () => {
  sessionCtrl.stop();
  signOut(auth);
});

function updateConnPill() {
  const pill = $("connStatusPill");
  if (!pill) return;
  if (!navigator.onLine) {
    pill.textContent = persistenceEnabled ? "Offline · Cached Mode" : "Offline";
    pill.classList.add("offline");
  } else {
    pill.textContent = "Live Sync";
    pill.classList.remove("offline");
  }
}
window.addEventListener("online", updateConnPill);
window.addEventListener("offline", updateConnPill);

$("btnMobileMenu")?.addEventListener("click", () => {
  $("sidebarNav")?.classList.toggle("mobile-open");
});
$("btnToggleSidebar")?.addEventListener("click", () => {
  $("sidebarNav")?.classList.toggle("collapsed");
  document.body.classList.toggle("sidebar-collapsed");
});

document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => state.setSection(btn.dataset.section));
});
$("btnTopProfile")?.addEventListener("click", () => state.setSection("profile"));

// Password visibility & Login handlers (Login ID + Password Only)
$("btnToggleAdminPw")?.addEventListener("click", () => {
  const inp = $("adminLoginPassword");
  if (!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
  $("btnToggleAdminPw").textContent = inp.type === "password" ? "Show" : "Hide";
});

$("adminPasswordLoginForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("authError")?.classList.add("hidden");
  $("authInfo")?.classList.add("hidden");
  const btn = $("btnAdminPasswordSignIn");
  const idVal = $("adminLoginIdentifier").value.trim();
  const pwVal = $("adminLoginPassword").value;
  btn.disabled = true;
  btn.textContent = "Signing in...";
  try {
    await signInWithLoginIdPassword({ auth, identifier: idVal, password: pwVal });
  } catch (err) {
    $("authError").textContent = err.message || "Invalid Login ID or password.";
    $("authError")?.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign In";
  }
});

// Forgot Password Request Handler -> submits ticket to /password_reset_requests
$("btnForgotAdminPw")?.addEventListener("click", async () => {
  $("authError")?.classList.add("hidden");
  $("authInfo")?.classList.add("hidden");
  const loginId = $("adminLoginIdentifier").value.trim();
  if (!loginId) {
    $("authError").textContent = "Enter your FLMS Login ID above before requesting a password reset.";
    $("authError")?.classList.remove("hidden");
    return;
  }
  try {
    await submitPasswordResetRequest({
      db,
      loginId,
      contactNote: "Requested admin password reset from Admin Control Panel login screen",
      portal: "ADMIN_PANEL"
    });
    $("authInfo").textContent = `Password reset request logged for "${loginId}". Contact the Primary Owner Admin to issue a new temporary password via Firebase Console.`;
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

// Mandatory First-Login Forced Password Rotation Modal Handlers
$("btnAdminForceSignOut")?.addEventListener("click", async () => {
  $("forcePwBackdrop")?.classList.remove("open");
  sessionCtrl.stop();
  clearStreams();
  clearSensitiveMemory();
  await signOut(auth);
});

$("btnAdminForceSave")?.addEventListener("click", async () => {
  const errEl = $("adminForcePwErr");
  const btn = $("btnAdminForceSave");
  errEl?.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Updating...";
  try {
    await completeForcedPasswordChange({
      auth,
      db,
      currentTempPassword: $("adminForceOldPw").value,
      newPassword: $("adminForceNewPw1").value,
      confirmPassword: $("adminForceNewPw2").value
    });
    if (state.profile) {
      state.profile.mustChangePassword = false;
      state.profile.tempPasswordUsed = true;
    }
    $("adminForceOldPw").value = "";
    $("adminForceNewPw1").value = "";
    $("adminForceNewPw2").value = "";
    $("forcePwBackdrop")?.classList.remove("open");
    toast("Password updated securely. Welcome to FLMS Admin Control Panel.");
    startAdminStreams();
    renderCurrentSection();
  } catch (err) {
    errEl.textContent = err.message || "Unable to update temporary password.";
    errEl?.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Update Password & Continue";
  }
});

// Topbar Global Search & Alerts Popover
$("globalAdminSearch")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = e.target.value.trim().toLowerCase();
  if (!q) return;
  const hitLead = state.leads.find((l) => (l.leadNumber || "").toLowerCase().includes(q) || (l.customerName || "").toLowerCase().includes(q));
  const hitEmp = state.users.find((u) => (u.name || "").toLowerCase().includes(q) || (u.employeeId || "").toLowerCase().includes(q));
  const hitTask = state.tasks.find((t) => (t.title || "").toLowerCase().includes(q) || (t.ownerName || "").toLowerCase().includes(q));
  const hitBr = state.branches.find((b) => (b.name || "").toLowerCase().includes(q) || (b.code || "").toLowerCase().includes(q));
  if (hitLead) {
    state.filters.leadSearch = q;
    state.setSection("leads");
  } else if (hitEmp) {
    state.filters.empSearch = q;
    state.setSection("employees");
  } else if (hitTask) {
    state.filters.taskSearch = q;
    state.setSection("tasks");
  } else if (hitBr) {
    state.filters.brSearch = q;
    state.setSection("branches");
  } else {
    state.filters.prodSearch = q;
    state.setSection("products");
  }
});

$("btnAdminAlerts")?.addEventListener("click", () => {
  const pendingLeads = state.leads.filter((l) => normalizeLeadStatus(l.status) === "PENDING");
  const pendingResets = state.passwordResetRequests.filter((r) => r.status === "PENDING");
  const nowMs = Date.now();
  const overdueLeads = state.leads.filter((l) => {
    const fMs = l.nextFollowUpAt?.seconds ? l.nextFollowUpAt.seconds * 1000 : 0;
    return fMs > 0 && fMs < nowMs && !["APPROVED", "REJECTED"].includes(normalizeLeadStatus(l.status));
  });
  const overdueTasks = state.tasks.filter((t) => {
    const dMs = t.dueAt?.seconds ? t.dueAt.seconds * 1000 : 0;
    return dMs > 0 && dMs < nowMs && (t.status || (t.completed ? "COMPLETED" : "OPEN")) !== "COMPLETED";
  });
  openModal(
    "Governance & Operational Alerts",
    `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div class="info-banner" style="margin-top:0;">
        <strong>${pendingLeads.length}</strong> lead(s) in Pending Lead review queue.
      </div>
      <div class="${overdueLeads.length ? "warn-banner" : "info-banner"}" style="margin-top:0;">
        <strong>${overdueLeads.length}</strong> lead(s) with overdue follow-ups · <strong>${overdueTasks.length}</strong> overdue task(s).
      </div>
      <div class="${pendingResets.length ? "warn-banner" : "info-banner"}" style="margin-top:0;">
        <strong>${pendingResets.length}</strong> pending Password Reset Request(s) in Audit &amp; Security queue.
      </div>
    </div>
    `
  );
});

function subscribeAreas(branchId) {
  if (state.areaUnsub) {
    state.areaUnsub();
    state.areaUnsub = null;
  }
  if (!branchId) {
    state.areas = [];
    if (state.section === "branches") renderCurrentSection();
    return;
  }
  state.areaUnsub = onSnapshot(collection(db, "branches", branchId, "areas"), (snap) => {
    state.areas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (state.section === "branches") renderCurrentSection();
  });
}

async function logAuthEvent(uid, email, outcome, details) {
  try {
    const ref = doc(collection(db, "auth_events"));
    await setDoc(ref, {
      uid,
      email: email || "",
      portal: "ADMIN_PANEL",
      outcome,
      details,
      createdAt: serverTimestamp()
    });
  } catch (_) {}
}

onAuthStateChanged(auth, async (user) => {
  clearStreams();
  sessionCtrl.stop();
  clearInterval(sessionTicker);
  $("forcePwBackdrop")?.classList.remove("open");
  state.user = user;
  if (!user) {
    clearSensitiveMemory();
    $("loginShell").classList.remove("hidden");
    $("adminShell").classList.add("hidden");
    return;
  }

  await persistenceReady;

  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef).catch(() => null);
  const profile = userSnap?.exists() ? userSnap.data() : null;

  // Enforce deactivated or archived lock immediately
  if (profile && (profile.status === "INACTIVE" || profile.status === "ARCHIVED" || profile.archived === true)) {
    await logAuthEvent(user.uid, user.email, "DENIED", `Disabled/archived account (${profile.status}) blocked at Admin Panel`);
    $("authError").textContent = "Your account has been deactivated or archived by an Administrator. Access denied.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  // Enforce temporary password expiry check before allowing dashboard entry
  const pwState = evaluateForcedPasswordState(profile);
  if (pwState.mustChange && pwState.expired) {
    await logAuthEvent(user.uid, user.email, "TEMP_PASSWORD_EXPIRED", "Expired single-use temporary password blocked at Admin Panel");
    $("authError").textContent = "Your temporary password has expired (24-hour validity elapsed). Request an Admin password reset or new temporary credential.";
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  // Backend-verified Admin / Portal Probe (Zero hardcoded frontend email checks)
  const adminDocSnap = await getDoc(doc(db, "admins", user.uid)).catch(() => null);
  let portalProbeOk = false;
  try {
    await getDoc(doc(db, "admin_access", "status"));
    portalProbeOk = true;
  } catch (_) {
    portalProbeOk = false;
  }

  const isAdminDoc = Boolean(adminDocSnap?.exists());
  const role = profile?.role || (isAdminDoc || portalProbeOk ? "ADMIN" : "RM");
  const isAdmin = isAdminDoc || role === "ADMIN" || (portalProbeOk && !profile);
  const portalEligible = isAdmin || FLMS_CONFIG.portalEligibleRoles.includes(role);

  if (!portalEligible) {
    await logAuthEvent(user.uid, user.email, "DENIED", `Unauthorized role (${role}) attempted Admin Panel access`);
    $("authError").textContent = `Access Denied for ${profile?.loginId || user.email} (Role: ${role}). Only Admin, CEO, COO, BM, or CPA accounts may access the Control Panel.`;
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  state.profile = profile;
  state.role = role;
  state.isAdmin = isAdmin;
  state.actorName = profile?.name || user.displayName || profile?.loginId || "Administrator";

  if (profile?.loginId && user.email) {
    rememberPairedLoginId(profile.loginId, user.email);
  }
  if (profile) {
    updateDoc(userRef, { lastLoginAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch(() => {});
  }

  if (isAdmin) {
    await ensureDefaultPermissionsSeeded(db, state.actorName, user.uid);
  }
  await logAuthEvent(user.uid, user.email, "SUCCESS", `Signed into Admin Control Panel as ${role}`);

  $("loginShell").classList.add("hidden");
  $("adminShell").classList.remove("hidden");
  $("adminUserPill").textContent = `${state.actorName} · ${role}`;
  updateConnPill();

  sessionCtrl.start();
  startIdlePillUpdater();

  // Block dashboard access if first-login temporary password must still be rotated
  if (pwState.mustChange) {
    $("forcePwBackdrop")?.classList.add("open");
    return;
  }

  startAdminStreams();
  renderCurrentSection();
});

function startAdminStreams() {
  const isGlobal = state.isAdmin || FLMS_CONFIG.globalScopeRoles.includes(state.role);
  const branchId = state.profile?.branchId || "br_mumbai_west";
  const branchName = state.profile?.branchName || "Mumbai West";

  const leadsQ = isGlobal ? collection(db, "leads") : query(collection(db, "leads"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(leadsQ, (snap) => {
      state.leads = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      updateSidebarCounts();
      if (["dashboard", "leads", "kyc", "reports", "products", "branches", "employees", "dsa"].includes(state.section)) renderCurrentSection();
    }, (err) => console.warn("Leads stream:", err.message))
  );

  const usersQ = isGlobal ? collection(db, "users") : query(collection(db, "users"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(usersQ, (snap) => {
      state.users = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      updateSidebarCounts();
      if (["dashboard", "employees", "permissions", "branches", "tasks", "reports"].includes(state.section)) renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "branches"), (snap) => {
      state.branches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!state.selectedBranchId && state.branches.length) {
        state.selectedBranchId = state.branches[0].id;
        subscribeAreas(state.selectedBranchId);
      }
      if (["dashboard", "branches", "geography", "permissions", "settings", "employees", "tasks"].includes(state.section)) renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "geo_countries"), (snap) => {
      state.geoCountries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "geography") renderCurrentSection();
    })
  );
  state.unsubs.push(
    onSnapshot(collection(db, "geo_states"), (snap) => {
      state.geoStates = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "geography") renderCurrentSection();
    })
  );
  state.unsubs.push(
    onSnapshot(collection(db, "geo_districts"), (snap) => {
      state.geoDistricts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "geography") renderCurrentSection();
    })
  );

  const tasksQ = isGlobal ? collection(db, "tasks") : query(collection(db, "tasks"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(tasksQ, (snap) => {
      state.tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      updateSidebarCounts();
      if (["dashboard", "tasks", "reports"].includes(state.section)) renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "loan_catalog"), (snap) => {
      state.products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (["dashboard", "products", "settings"].includes(state.section)) renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "dsa_partners"), (snap) => {
      state.dsas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      updateSidebarCounts();
      if (["dashboard", "settings", "branches", "dsa", "leads"].includes(state.section)) renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "master_options"), (snap) => {
      state.masterOptions = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
      if (["settings", "employees"].includes(state.section)) renderCurrentSection();
    })
  );

  const visitQ = isGlobal ? collection(db, "site_visits") : query(collection(db, "site_visits"), where("branchName", "==", branchName));
  state.unsubs.push(
    onSnapshot(visitQ, (snap) => {
      state.visits = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "reports") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "roles"), (snap) => {
      state.roles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "permissions") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "permission_catalog"), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = { id: d.id, ...d.data() }; });
      state.catalogMap = m;
      renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "role_permissions"), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = d.data(); });
      state.rolePermissions = m;
      renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "branch_permissions"), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = d.data(); });
      state.branchPermissions = m;
      if (state.section === "permissions") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "ui_field_configs"), (snap) => {
      const m = {};
      snap.docs.forEach((d) => { m[d.id] = d.data(); });
      state.uiFieldConfigs = m;
      if (state.section === "permissions") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(doc(db, "user_permissions", state.user.uid), (snap) => {
      state.myOverrides = snap.exists() ? snap.data().overrides || {} : {};
      updateSidebarVisibility();
      renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(doc(db, "system_settings", "global"), (snap) => {
      state.systemSettings = snap.exists() ? snap.data() : null;
      if (state.section === "settings") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(doc(db, "system_settings", "media_retention"), (snap) => {
      state.mediaRetentionSettings = snap.exists() ? snap.data() : null;
      if (state.section === "settings") renderCurrentSection();
    })
  );

  if (state.isAdmin) {
    state.unsubs.push(
      onSnapshot(collection(db, "admins"), (snap) => {
        const m = {};
        snap.docs.forEach((d) => { m[d.id] = { id: d.id, ...d.data() }; });
        state.adminsMap = m;
        if (["employees", "profile"].includes(state.section)) renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(collection(db, "user_permissions"), (snap) => {
        const m = {};
        snap.docs.forEach((d) => { m[d.id] = d.data(); });
        state.allUserPermissions = m;
        if (state.section === "permissions") renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(query(collection(db, "password_reset_requests"), orderBy("createdAt", "desc"), limit(100)), (snap) => {
        state.passwordResetRequests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (["dashboard", "audit"].includes(state.section)) renderCurrentSection();
      })
    );
  }

  if (state.isAdmin || ["COO", "CEO"].includes(state.role)) {
    state.unsubs.push(
      onSnapshot(query(collection(db, "admin_audit_logs"), orderBy("createdAt", "desc"), limit(150)), (snap) => {
        state.auditLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (["dashboard", "audit", "permissions"].includes(state.section)) renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(query(collection(db, "AuditLog"), orderBy("timestamp", "desc"), limit(150)), (snap) => {
        state.enterpriseAuditLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (state.section === "audit") renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(query(collection(db, "auth_events"), orderBy("createdAt", "desc"), limit(100)), (snap) => {
        state.authEvents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (state.section === "audit") renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(query(collection(db, "media_cleanup_runs"), orderBy("startedAt", "desc"), limit(50)), (snap) => {
        state.mediaCleanupRuns = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (["settings", "audit"].includes(state.section)) renderCurrentSection();
      })
    );
  }
}

function updateSidebarCounts() {
  if ($("navLeadsCount")) $("navLeadsCount").textContent = state.leads.length;
  if ($("navEmpCount")) $("navEmpCount").textContent = state.users.filter((u) => !u.archived).length;
  if ($("navDsaCount")) $("navDsaCount").textContent = state.dsas.filter((d) => !d.archived).length;
  if ($("navTasksCount")) $("navTasksCount").textContent = state.tasks.filter((t) => (t.status || (t.completed ? "COMPLETED" : "OPEN")) !== "COMPLETED").length;
  const kycCnt = state.leads.filter((l) => normalizeLeadStatus(l.status) === "PENDING").length;
  if ($("navKycCount")) $("navKycCount").textContent = kycCnt;
  if ($("adminAlertsCount")) $("adminAlertsCount").textContent = kycCnt;
}

function updateSidebarVisibility() {
  document.querySelectorAll(".nav-item[data-perm]").forEach((btn) => {
    const pkey = btn.dataset.perm;
    if (!pkey) return;
    const allowed =
      pkey === "dsa.manage"
        ? can(state, "dsa.manage", "view").allowed || can(state, "settings.manage", "view").allowed
        : can(state, pkey, "view").allowed;
    btn.classList.toggle("hidden", !allowed);
  });
}

const SECTION_TITLES = {
  dashboard: "1. Overview",
  employees: "2. Employee Management",
  permissions: "3. Roles & Permissions",
  branches: "4. Branch Management",
  geography: "5. Geographic Management",
  products: "6. Product Management",
  dsa: "7. DSA Partners",
  leads: "8. Lead Administration",
  kyc: "9. KYC Management",
  tasks: "10. Task Management",
  reports: "11. Reports & Analytics",
  audit: "12. Audit & Security",
  settings: "13. System Configuration",
  profile: "14. Admin Profile"
};

function renderCurrentSection() {
  if (!state.user) return;
  const container = $("adminMainContent");
  if (!container) return;
  const title = SECTION_TITLES[state.section] || "Admin Control Panel";
  $("topbarSectionTitle").textContent = title;
  if ($("topbarBreadcrumb")) $("topbarBreadcrumb").textContent = `FLMS Admin / ${title}`;
  updateSidebarVisibility();

  switch (state.section) {
    case "dashboard":
      renderMasterDashboard(container, state);
      break;
    case "employees":
      renderEmployeesModule(container, state, db, toast, openModal);
      break;
    case "roles":
      state.permTab = "role_hierarchy";
      renderPermissionsModule(container, state, db, toast, openModal);
      break;
    case "permissions":
      renderPermissionsModule(container, state, db, toast, openModal);
      break;
    case "branches":
      renderBranchesModule(container, state, db, toast, openModal);
      break;
    case "geography":
      renderGeographyModule(
        container,
        state,
        db,
        toast,
        openModal,
        state.isAdmin || can(state, "geo.manage", "edit").allowed
      );
      break;
    case "products":
      renderProductsModule(container, state, db, toast, openModal);
      break;
    case "dsa":
      renderDsaPartnersModule(container, state, db, toast, openModal);
      break;
    case "leads":
      renderLeadsAdminModule(container, state, db, toast, openModal);
      break;
    case "kyc":
      renderKycModule(container, state, db, toast, openModal);
      break;
    case "tasks":
      renderTasksAdminModule(
        container,
        state,
        db,
        toast,
        openModal,
        state.isAdmin || can(state, "tasks.assign", "edit").allowed,
        state.isAdmin || can(state, "tasks.manage", "edit").allowed
      );
      break;
    case "reports":
      renderReportsModule(container, state, db, toast);
      break;
    case "audit":
      renderAuditModule(container, state, db, toast);
      break;
    case "settings":
      renderSettingsModule(container, state, db, toast, openModal);
      break;
    case "profile":
      renderAdminProfileModule(container, state, auth, db, toast, openModal);
      break;
    default:
      renderMasterDashboard(container, state);
  }
}
