import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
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

import { ensureDefaultPermissionsSeeded, normalizeInviteId } from "./permissions.js";
import {
  can,
  renderMasterDashboard,
  renderEmployeesModule,
  renderRolesModule,
  renderPermissionsModule,
  renderBranchesModule,
  renderLeadsAdminModule,
  renderKycModule,
  renderReportsModule,
  renderAuditModule,
  renderSettingsModule
} from "./admin-modules.js";

const firebaseConfig = {
  apiKey: "AIzaSyA53tf3fw9QWhHvEiS5BKF6NBjEVHMsiEU",
  authDomain: "gen-lang-client-0724026716.firebaseapp.com",
  projectId: "gen-lang-client-0724026716",
  storageBucket: "gen-lang-client-0724026716.firebasestorage.app",
  messagingSenderId: "199823668859",
  appId: "1:199823668859:android:dda90651c15bbe0eb054de"
};
const DATABASE_ID = "ai-studio-android-flms-46aafe4a-4512-4aa5-a783-eaff5742c270";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {}, DATABASE_ID);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

let persistenceEnabled = false;
const persistenceReady = enableIndexedDbPersistence(db)
  .then(() => { persistenceEnabled = true; })
  .catch(() => { persistenceEnabled = false; });

const $ = (id) => document.getElementById(id);

const toast = (msg) => {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = "none"; }, 3400);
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

const state = {
  user: null,
  profile: null,
  role: "RM",
  isAdmin: false,
  actorName: "Admin",
  section: "dashboard",
  permTab: "role_matrix",
  reportTab: "employee",
  selectedPermRole: "RM",
  selectedPermUid: "",
  selectedBranchId: "",
  selectedLeadIds: new Set(),
  filters: {},
  leads: [],
  users: [],
  invites: [],
  branches: [],
  areas: [],
  products: [],
  dsas: [],
  attendance: [],
  visits: [],
  roles: [],
  catalogMap: {},
  rolePermissions: {},
  allUserPermissions: {},
  myOverrides: {},
  auditLogs: [],
  authEvents: [],
  systemSettings: null,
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

document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => state.setSection(btn.dataset.section));
});

$("btnGoogleSignIn")?.addEventListener("click", async () => {
  $("authError")?.classList.add("hidden");
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/unauthorized-domain") {
      $("authError").innerHTML = `Domain <code>${window.location.hostname}</code> is not authorized in Firebase Console &gt; Authentication &gt; Settings &gt; Authorized Domains.`;
    } else {
      $("authError").textContent = e.message || "Google Sign-In failed.";
    }
    $("authError")?.classList.remove("hidden");
  }
});

$("btnSignOut")?.addEventListener("click", () => signOut(auth));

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
  state.user = user;
  if (!user) {
    $("loginShell").classList.remove("hidden");
    $("adminShell").classList.add("hidden");
    return;
  }

  await persistenceReady;

  const userRef = doc(db, "users", user.uid);
  let userSnap = await getDoc(userRef).catch(() => null);
  let profile = userSnap?.exists() ? userSnap.data() : null;

  // Claim pre-provisioned invite if new user
  if (!profile && user.email) {
    const inviteId = normalizeInviteId(user.email);
    const invRef = doc(db, "employee_invites", inviteId);
    const invSnap = await getDoc(invRef).catch(() => null);
    if (invSnap && invSnap.exists() && invSnap.data().status === "INVITED") {
      const inv = invSnap.data();
      profile = {
        userId: user.uid,
        employeeId: inv.employeeId,
        name: inv.name || user.displayName || user.email.split("@")[0],
        email: user.email.toLowerCase(),
        mobile: inv.mobile || "9876543210",
        role: inv.role || "RM",
        designation: inv.designation || "Field Officer",
        branchId: inv.branchId || "br_mumbai_west",
        branchName: inv.branchName || "Mumbai West",
        area: inv.area || "",
        reportsTo: inv.reportsTo || "Branch Manager",
        reportsToUid: inv.reportsToUid || "",
        status: "ACTIVE",
        joiningDate: inv.joiningDate || "",
        monthlyTarget: inv.monthlyTarget || 20,
        monthlyVolumeTarget: inv.monthlyVolumeTarget || 5000000,
        biometricEnabled: false,
        notificationsEnabled: true,
        darkThemeEnabled: false,
        invitedBy: inv.invitedBy || "",
        inviteId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      await setDoc(userRef, profile).catch(() => {});
      await updateDoc(invRef, {
        status: "CLAIMED",
        claimedByUid: user.uid,
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }).catch(() => {});
    }
  }

  // Enforce deactivated user lock immediately
  if (profile && profile.status === "INACTIVE") {
    await logAuthEvent(user.uid, user.email, "DENIED", "Deactivated account blocked at Admin Panel");
    $("authError").textContent = "Your account has been deactivated by an Administrator. Access denied.";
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
  const portalEligible = isAdmin || ["BM", "CPA", "COO", "CEO", "ADMIN"].includes(role);

  if (!portalEligible) {
    await logAuthEvent(user.uid, user.email, "DENIED", `Unauthorized role (${role}) attempted Admin Panel access`);
    $("authError").textContent = `Access Denied for ${user.email} (Role: ${role}). Only Admin, CEO, COO, BM, or CPA accounts may access the Control Panel.`;
    $("authError").classList.remove("hidden");
    await signOut(auth);
    return;
  }

  state.profile = profile;
  state.role = role;
  state.isAdmin = isAdmin;
  state.actorName = profile?.name || user.displayName || user.email || "Administrator";

  if (isAdmin) {
    await ensureDefaultPermissionsSeeded(db, state.actorName, user.uid);
  }
  await logAuthEvent(user.uid, user.email, "SUCCESS", `Signed into Admin Control Panel as ${role}`);

  $("loginShell").classList.add("hidden");
  $("adminShell").classList.remove("hidden");
  $("adminUserPill").textContent = `${state.actorName} · ${role}`;
  updateConnPill();

  startAdminStreams();
  renderCurrentSection();
});

function startAdminStreams() {
  const isGlobal = state.isAdmin || ["COO", "CEO", "ADMIN"].includes(state.role);
  const branchId = state.profile?.branchId || "br_mumbai_west";
  const branchName = state.profile?.branchName || "Mumbai West";

  const leadsQ = isGlobal ? collection(db, "leads") : query(collection(db, "leads"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(leadsQ, (snap) => {
      state.leads = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      updateSidebarCounts();
      renderCurrentSection();
    }, (err) => console.warn("Leads stream:", err.message))
  );

  const usersQ = isGlobal ? collection(db, "users") : query(collection(db, "users"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(usersQ, (snap) => {
      state.users = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      updateSidebarCounts();
      renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "branches"), (snap) => {
      state.branches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!state.selectedBranchId && state.branches.length) {
        state.selectedBranchId = state.branches[0].id;
        subscribeAreas(state.selectedBranchId);
      }
      renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "loan_catalog"), (snap) => {
      state.products = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "settings") renderCurrentSection();
    })
  );

  state.unsubs.push(
    onSnapshot(collection(db, "dsa_partners"), (snap) => {
      state.dsas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "settings") renderCurrentSection();
    })
  );

  const attQ = isGlobal ? collection(db, "attendance") : query(collection(db, "attendance"), where("branchId", "==", branchId));
  state.unsubs.push(
    onSnapshot(attQ, (snap) => {
      state.attendance = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (state.section === "reports") renderCurrentSection();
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
      if (state.section === "roles") renderCurrentSection();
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

  if (state.isAdmin) {
    state.unsubs.push(
      onSnapshot(collection(db, "user_permissions"), (snap) => {
        const m = {};
        snap.docs.forEach((d) => { m[d.id] = d.data(); });
        state.allUserPermissions = m;
        if (state.section === "permissions") renderCurrentSection();
      })
    );
    state.unsubs.push(
      onSnapshot(collection(db, "employee_invites"), (snap) => {
        state.invites = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (state.section === "employees") renderCurrentSection();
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
      onSnapshot(query(collection(db, "auth_events"), orderBy("createdAt", "desc"), limit(100)), (snap) => {
        state.authEvents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (state.section === "audit") renderCurrentSection();
      })
    );
  }
}

function updateSidebarCounts() {
  if ($("navLeadsCount")) $("navLeadsCount").textContent = state.leads.length;
  if ($("navEmpCount")) $("navEmpCount").textContent = state.users.length;
  if ($("navKycCount")) $("navKycCount").textContent = state.leads.filter((l) => ["DOCUMENTS", "UNDERWRITING"].includes(l.status)).length;
}

function updateSidebarVisibility() {
  document.querySelectorAll(".nav-item[data-perm]").forEach((btn) => {
    const pkey = btn.dataset.perm;
    if (!pkey) return;
    const allowed = can(state, pkey, "view").allowed;
    btn.classList.toggle("hidden", !allowed);
  });
}

const SECTION_TITLES = {
  dashboard: "Master Executive Dashboard",
  employees: "Employee Management & Lifecycle",
  roles: "Role Hierarchy Management",
  permissions: "Centralized Permission Control Center",
  branches: "Branch & Area Management",
  leads: "Lead Management Administration",
  kyc: "KYC & Compliance Desk",
  reports: "Reports & MIS Analytics",
  audit: "Audit & Security Center",
  settings: "System & Product Settings"
};

function renderCurrentSection() {
  if (!state.user) return;
  const container = $("adminMainContent");
  if (!container) return;
  $("topbarSectionTitle").textContent = SECTION_TITLES[state.section] || "Admin Control Panel";
  updateSidebarVisibility();

  switch (state.section) {
    case "dashboard":
      renderMasterDashboard(container, state);
      break;
    case "employees":
      renderEmployeesModule(container, state, db, toast, openModal);
      break;
    case "roles":
      renderRolesModule(container, state);
      break;
    case "permissions":
      renderPermissionsModule(container, state, db, toast, openModal);
      break;
    case "branches":
      renderBranchesModule(container, state, db, toast);
      break;
    case "leads":
      renderLeadsAdminModule(container, state, db, toast, openModal);
      break;
    case "kyc":
      renderKycModule(container, state, db, toast, openModal);
      break;
    case "reports":
      renderReportsModule(container, state, db, toast);
      break;
    case "audit":
      renderAuditModule(container, state);
      break;
    case "settings":
      renderSettingsModule(container, state, db, toast);
      break;
    default:
      renderMasterDashboard(container, state);
  }
}
